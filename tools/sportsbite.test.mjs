import test from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { fetchSportsBiteGames } from "./sportsbite.mjs";

const embed = "https://embed.sportsbite.org/schedule-embed/embed/evt-123abc";
const event = {
  id: "evt-123abc", title: "Utah Jazz vs. Portland Trail Blazers", sport: "basketball",
  starts_at: "2026-12-04T03:00:00.000Z", status: "live", embed_url: embed,
  tournament: { name: "NBA" }, teams: { home: { name: "Utah Jazz" }, away: { name: "Portland Trail Blazers" } },
  streams: [
    { stable_embed_url: embed + "?server=1", quality: "FHD" },
    { stable_embed_url: embed + "?server=2", quality: "HD" },
    { stable_embed_url: embed.replace("123abc", "another") + "?server=3" },
    { stable_embed_url: embed + "?server=1&other=value" },
  ],
};

const reply = data => Object.assign(Readable.from([Buffer.from(JSON.stringify(data))]), { statusCode: 200 });

test("collects only live, bound SportsBite players and preserves assigned server identities", async () => {
  const result = await fetchSportsBiteGames({ request: async url => {
    assert.equal(new URL(url).searchParams.get("status"), "live");
    return reply({ events: [event, { ...event, status: "upcoming" }, { ...event, embed_url: null }] });
  } });
  assert.equal(result.error, "");
  assert.equal(result.catalogCount, 3);
  assert.equal(result.games.length, 1);
  const [game] = result.games;
  assert.equal(game.homeTeam, "Utah Jazz");
  assert.deepEqual(game.sources.map(source => [source.embedUrl, source.url]), [
    [embed + "?server=1", ""], [embed + "?server=2", ""],
  ]);
});
