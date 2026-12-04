import test from "node:test";
import assert from "node:assert/strict";
import { filterRetiredSources, deriveRetiredSourceSnapshot, isRetiredSource } from "./retired-snapshot.mjs";
import { compareFeedSourceCoverage } from "./feed-safety.mjs";
import { buildProviderHealth } from "./provider-health.mjs";
import { deduplicateFeedSources, inspectStreamCapabilities, sourceProvenanceErrors } from "./scrape-streams.mjs";

const active = { provider: "PPV", name: "PPV • Main", embedUrl: "https://ppv.st/player/main" };
const retired = [
  { provider: "ZLive", providerSourceRef: "zlive:old" },
  { provider: "SportsUpa", name: "SportsUpa • Main HD" },
  { provider: "PPV", embedProvider: "zLiVe" },
  { provider: "PPV", name: "SportsUpa • Old" },
  { provider: "PPV", providerSourceRef: "zlive:old" },
  { provider: "PPV", embedUrl: "https://iptv.zlive.st/streams" },
  { provider: "PPV", url: "https://spotsupa.st/old.m3u8" },
];

test("current and fallback retirement preserves mixed sources and schedule-only rows", () => {
  for (const source of retired) {
    assert.equal(isRetiredSource(source), true);
    const rows = [
      { id: "retired", sources: [source] },
      { id: "mixed", sources: [source, active] },
      { id: "scheduled", provider: "espn-schedule", sources: [] },
      { id: "empty-old", provider: "sportsupa", sources: [] },
    ];
    const result = filterRetiredSources(rows);
    assert.deepEqual(result.map((game) => game.id), ["mixed", "scheduled"]);
    assert.deepEqual(result[0].sources, [active]);
    assert.equal(rows[1].sources.length, 2);
  }
});

test("retirement removes public snapshot metrics and active health entries", () => {
  const result = deriveRetiredSourceSnapshot({
    games: [{ id: "mixed", sources: [retired[0], retired[1], active] }],
    catalogCounts: { zlive: 20, sportsupaMain: 10, sportsupaAdmin: 5, ppv: 1 },
  }, {
    catalogCounts: { zlive: 20, sportsupaMain: 10, ppv: 1 },
    providerHealth: { ZLive: {}, SportsUpa: {}, PPV: { state: "available" } },
    qualityFilteredSourceCount: 4,
    qualityFilteredSourcesByProvider: { ZLive: 1, SportsUpa: 2, PPV: 1 },
  });
  assert.deepEqual(result.feed.catalogCounts, { ppv: 1 });
  assert.deepEqual(result.status.catalogCounts, { ppv: 1 });
  assert.deepEqual(result.status.providerHealth, { PPV: { state: "available" } });
  assert.equal(result.status.qualityFilteredSourceCount, 1);
  assert.deepEqual(result.feed.games[0].sources, [active]);
  const health = buildProviderHealth({ games: [{ sources: retired }], catalogCounts: { zlive: 20, sportsupaMain: 10 } });
  assert.equal(Object.hasOwn(health, "ZLive"), false);
  assert.equal(Object.hasOwn(health, "SportsUpa"), false);
});

test("intentional retirement neither blocks publication nor conceals active source loss", () => {
  const now = new Date("2026-12-03T20:00:00Z");
  const game = (sources) => ({ status: "live", startsAt: "2026-12-03T19:00:00Z", endsAt: "2026-12-03T22:00:00Z", sources });
  const previous = { updatedAt: now.toISOString(), games: [game(retired)] };
  assert.equal(compareFeedSourceCoverage(previous, [], now, { minimumPreviousSources: 1 }).materialLoss, false);
  previous.games.push(game([active]));
  const loss = compareFeedSourceCoverage(previous, [game(retired)], now, { minimumPreviousSources: 1 });
  assert.equal(loss.previousSourceCount, 1);
  assert.equal(loss.currentSourceCount, 0);
  assert.equal(loss.materialLoss, true);
});

test("StreamFree live embed labels survive publication gates", async () => {
  const source = {
    provider: "StreamFree", embedProvider: "StreamFree", name: "StreamFree • HD", url: "",
    embedUrl: "https://strmfree.pk/embed/soccer/home-away720p1",
    headers: { Referer: "https://strmfree.pk/" }, hd: true, maxHeight: 720,
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(`<html>${"current live player ".repeat(20)}</html>`);
  try {
    assert.equal(await inspectStreamCapabilities(source), source);
    assert.deepEqual(sourceProvenanceErrors([{ id: "streamfree-game", sources: [source] }]), []);
    assert.deepEqual(deduplicateFeedSources([source, source]), [source]);
    assert.equal(filterRetiredSources([{ sources: [source] }])[0].sources[0].name, "StreamFree • HD");
  } finally {
    globalThis.fetch = originalFetch;
  }
});
