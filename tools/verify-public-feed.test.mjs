import assert from 'node:assert/strict';
import test from 'node:test';
import {validateCandidate, verifyPublication} from './verify-public-feed.mjs';

const nowMs = Date.parse('2026-12-14T18:00:00Z');
const iso = (ms) => new Date(ms).toISOString();
const encode = (value) => Buffer.from(JSON.stringify(value));

function candidate(ms = nowMs, gamesFields = {}, statusFields = {}) {
  const updatedAt = iso(ms);
  return {
    'games.json': encode({
      feedSchemaVersion: 2, updatedAt, games: [{id: '1', status: 'live', sources: [{provider: 'Fixture'}]}],
      ...gamesFields,
    }),
    'status.json': encode({updatedAt, gameCount: 1, ...statusFields}),
  };
}

test('candidate validation enforces schema, consistent metadata and inclusive freshness boundaries', () => {
  assert.doesNotThrow(() => validateCandidate(candidate(nowMs - 30 * 60_000), nowMs));
  assert.doesNotThrow(() => validateCandidate(candidate(nowMs + 2 * 60_000), nowMs));
  assert.throws(() => validateCandidate(candidate(nowMs - 30 * 60_000 - 1), nowMs));
  assert.throws(() => validateCandidate(candidate(nowMs + 2 * 60_000 + 1), nowMs));
  assert.throws(() => validateCandidate(candidate(nowMs, {feedSchemaVersion: 1}), nowMs));
  const nonIso = {updatedAt: '2026-12-14 18:00:00Z'};
  assert.throws(() => validateCandidate(candidate(nowMs, nonIso, nonIso), nowMs));
  assert.throws(() => validateCandidate(candidate(nowMs, {games: [{id: '1', sources: [{provider: 'Fixture'}]}]}), nowMs));
  assert.throws(() => validateCandidate(candidate(nowMs, {}, {gameCount: 2}), nowMs));
  assert.throws(() => validateCandidate(candidate(nowMs, {}, {updatedAt: iso(nowMs - 1)}), nowMs));
});

async function verifyWithFixtures(expected, respond, attempts) {
  const requests = [];
  const sleeps = [];
  await verifyPublication(expected, {
    attempts,
    now: () => nowMs,
    sleep: async (ms) => { sleeps.push(ms); },
    fetcher: async (url) => {
      const name = new URL(url).pathname.split('/').at(-1);
      assert.ok(Object.hasOwn(expected, name), `Unexpected file: ${name}`);
      requests.push(name);
      return respond(name, sleeps.length);
    },
  });
  return {requests, sleeps};
}

test('publication requires the exact body of both files', async () => {
  const files = candidate();
  for (const changed of Object.keys(files)) {
    const result = await verifyWithFixtures(files, (name, attempt) =>
      new Response(attempt === 0 && name === changed
        ? Buffer.concat([files[name], Buffer.from('\n')])
        : files[name]), 2);
    assert.equal(result.sleeps.length, 1);
    assert.deepEqual(new Set(result.requests), new Set(Object.keys(files)));
  }
});

test('publication retries an older snapshot and transient fetch failures', async () => {
  const files = candidate();
  const older = candidate(nowMs - 60_000);
  const result = await verifyWithFixtures(files, (name, attempt) => {
    if (attempt === 1) throw new Error('Temporary transport failure');
    if (attempt === 2) return new Response('Temporary gateway failure', {status: 503});
    return new Response(attempt === 0 ? older[name] : files[name]);
  }, 4);
  assert.equal(result.sleeps.length, 3);
});

test('publication rejects a permanent mismatch without leaking expected or received bodies', async () => {
  const expectedMarker = 'expected-private-fixture-body';
  const receivedMarker = 'received-private-fixture-body';
  const files = candidate(nowMs, {games: [{id: '1', status: 'upcoming', sources: [{provider: expectedMarker}]}]});
  const mismatch = candidate(nowMs, {games: [{id: '1', status: 'upcoming', sources: [{provider: receivedMarker}]}]});
  const seenAttempts = new Set();
  await assert.rejects(
    verifyWithFixtures(files, (name, attempt) => {
      seenAttempts.add(attempt);
      return new Response(mismatch[name]);
    }, 3),
    (error) => {
      assert.ok(error instanceof Error);
      assert.ok(error.message);
      assert.ok(!error.message.includes(expectedMarker));
      assert.ok(!error.message.includes(receivedMarker));
      return true;
    },
  );
  assert.deepEqual([...seenAttempts], [0, 1, 2]);
});
