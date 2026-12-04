import { test } from "node:test";
import assert from "node:assert/strict";
import { fetchStreamFreeGames } from "./streamfree.mjs";

const now = new Date("2026-12-03T23:00:00Z");
const key = "away-vs-home";
const base = `https://strmfree.st/embed/hockey/${key}`;
const row = {
  name: "Away vs Home", category: "hockey", league: "NHL", stream_key: key,
  match_timestamp: now.getTime() / 1000, is_external: false, iframe: base + "1080p",
  team1: { name: "Away" }, team2: { name: "Home" },
};

function fixture(sources, streamKey = key) {
  return async url => Response.json(url.endsWith("/streams")
    ? { streams: [row] }
    : { stream_key: streamKey, sources });
}

test("publishes only live exact-event variants from official embed hosts", async () => {
  const variants = [
    { url: base + "1080p", quality: "FHD", live: true },
    { url: base + "1080p", quality: "FHD", live: true },
    { url: base + "1080p2", quality: "FHD", live: false },
    { url: base + "-other1080p", quality: "FHD", live: true },
    { url: base.replace("strmfree.st", "strmfree.st.example.test"), live: true },
    { url: base + "720p?redirect=elsewhere", quality: "HD", live: true },
  ];
  const result = await fetchStreamFreeGames(now, { fetcher: fixture(variants) });
  assert.equal(result.error, "");
  assert.equal(result.catalogCount, 1);
  assert.deepEqual(result.games[0].sources.map(source => source.embedUrl), [base + "1080p"]);
  assert.equal(result.games[0].sources[0].maxHeight, 1080);
  assert.equal(result.games[0].awayTeam, "Away");
});

test("a source response for another event cannot populate this row", async () => {
  const result = await fetchStreamFreeGames(now, {
    fetcher: fixture([{ url: base, live: true, quality: "FHD" }], "unrelated"),
  });
  assert.deepEqual(result.games, []);
  assert.match(result.error, /source lists/);
});
