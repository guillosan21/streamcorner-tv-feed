import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { isTrustedFeedBaseline } from "./feed-baseline.mjs";

const publicRoot = "https://guillosan21.github.io/streamcorner-tv-feed/";
const names = ["games.json", "status.json"];

// Match the Android catalog admission window, including its clock-skew allowance.
function checkAge(updatedAt, nowMs) {
  const age = nowMs - Date.parse(updatedAt);
  if (!Number.isFinite(age) || age > 30 * 60_000 || age < -2 * 60_000) {
    throw new Error("Feed timestamp outside the app freshness window");
  }
}

export function validateCandidate(files, nowMs) {
  let feed, status;
  try {
    feed = JSON.parse(files["games.json"]);
    status = JSON.parse(files["status.json"]);
  } catch {
    throw new Error("Invalid feed JSON");
  }
  if (!isTrustedFeedBaseline(feed) || typeof feed.updatedAt !== "string" ||
      new Date(feed.updatedAt).toISOString() !== feed.updatedAt ||
      !feed.games.every(game => game.status === "live" || game.status === "upcoming")) {
    throw new Error("Invalid generated feed schema or timestamp");
  }
  if (status?.updatedAt !== feed.updatedAt || status.gameCount !== feed.games.length) {
    throw new Error("Feed and status timestamp or game count mismatch");
  }
  checkAge(feed.updatedAt, nowMs);
  return { updatedAt: feed.updatedAt, gameCount: feed.games.length };
}

async function checkFile(name, expected, fetcher) {
  // Read the canonical app URL. A cache-busted URL can succeed while users see old data.
  try {
    const response = await fetcher(publicRoot + name, {
      headers: { "Cache-Control": "max-age=0", Accept: "application/json" },
      signal: AbortSignal.timeout(12_000),
      redirect: "error",
    });
    if (!response.ok) {
      await response.body?.cancel();
      return name + " HTTP " + response.status;
    }
    let offset = 0;
    for await (const chunk of response.body) {
      if (!expected.subarray(offset, offset + chunk.length).equals(chunk)) {
        return name + " differs from the upload";
      }
      offset += chunk.length;
    }
    return offset === expected.length ? null : name + " truncated";
  } catch {
    return name + " unavailable";
  }
}

export async function verifyPublication(files, {
  fetcher = fetch, now = Date.now, sleep = delay, attempts = 5,
} = {}) {
  const candidate = validateCandidate(files, now());
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const failures = (await Promise.all(names.map(name => checkFile(name, files[name], fetcher)))).filter(Boolean);
    checkAge(candidate.updatedAt, now());
    if (!failures.length) return candidate;
    console.warn(`Public check ${attempt}/${attempts} — ${failures.join(", ")}`);
    if (attempt < attempts) await sleep(15_000);
  }
  throw new Error("Public feed did not match this deployment");
}

if (import.meta.main) {
  const files = Object.fromEntries(await Promise.all(names.map(async name => [name, await readFile("site/" + name)])));
  const local = process.argv.includes("--local");
  const result = local ? validateCandidate(files, Date.now()) : await verifyPublication(files);
  console.log(`${local ? "Generated" : "Verified public"} feed ${result.updatedAt} (${result.gameCount} games)`);
}
