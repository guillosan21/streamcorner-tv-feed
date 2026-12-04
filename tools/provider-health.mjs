// Publisher observations only: source references do not prove successful playback.
const PROVIDERS = [
  ["StreamCorner", "streamcorner"],
  ["TimStreams", "timstreams"],
  ["PPV", "ppv"],
  ["DLStreams", "dlstreams"],
  ["StreamFree", "streamfree"],
  ["SportsBite", "sportsbite"],
  ["Sports Streams", "highfly"],
];

const count = (value) => Number.isSafeInteger(value) && value >= 0 ? value : 0;

export function buildProviderHealth({ games = [], catalogCounts = {}, collectors = {} } = {}) {
  const sources = games.flatMap((game) => Array.isArray(game.sources) ? game.sources : []);
  return Object.fromEntries(PROVIDERS.map(([provider, key]) => {
    const collector = collectors[key] || {};
    const catalogCount = count(catalogCounts[key]);
    const sourceCount = sources.filter((source) => source?.provider === provider).length;
    const failed = key === "streamcorner" && typeof collector.collectionFailed === "boolean"
        ? collector.collectionFailed : Boolean(collector.error || collector.errors?.length);
    const state = failed
      ? (sourceCount || catalogCount ? "degraded" : "unavailable")
      : sourceCount ? "available" : "no-playable-sources";
    // Select fixed strings; never publish collector errors, URLs, or installation data.
    const diagnostic = key === "timstreams" && collector.unreachablePlayerHostCount > 0
      ? "Player connections failed twice. Affected sources are withheld while the catalog remains available."
      : state === "unavailable" ? "Collector failed; no current catalog or published source references."
      : state === "degraded" ? "Collector failure; partial catalog or source coverage may remain."
      : state === "available" ? "Source references published; playback is not verified by this status."
      : "No current source references published; no collector failure reported.";
    return [provider, { state, catalogCount, sourceCount, diagnostic }];
  }));
}
