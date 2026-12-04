const ORIGIN = "https://strmfree.pk";
const EMBED_HOSTS = new Set(["strmfree.pk", "strmfree.st", "streamfree.top"]);
const SPORTS = {
  soccer: "Soccer", basketball: "Basketball", hockey: "Hockey", combat: "Combat Sports",
  baseball: "Baseball", football: "Football", racing: "Motorsports", tennis: "Tennis", cricket: "Cricket",
};
const KEY = /^[a-z0-9][a-z0-9-]{0,119}$/;
const QUALITY_HEIGHTS = { SD: 480, HD: 720, FHD: 1080, "4K": 2160 };
const MAX_BYTES = 512_000;

async function readJson(fetcher, path) {
  const response = await fetcher(ORIGIN + path, {
    redirect: "error",
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(5_000),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const chunks = [];
  let length = 0;
  for await (const chunk of response.body) {
    length += chunk.byteLength;
    if (length > MAX_BYTES) throw new Error("response too large");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function boundEmbed(value, category, key) {
  try {
    if (typeof value !== "string" || value.length > 512) return null;
    const url = new URL(value);
    if (url.protocol !== "https:" || !EMBED_HOSTS.has(url.host) || url.username || url.password ||
        url.search || url.hash || value !== url.href) return null;
    const base = `/embed/${category}/${key}`;
    const suffix = url.pathname.startsWith(base) ? url.pathname.slice(base.length) : null;
    return suffix !== null && /^(?:(?:[1-9][0-9]{2,3})p[1-9]?)?$/.test(suffix) ? url.href : null;
  } catch {
    return null;
  }
}

function safeLabel(value, max = 180) {
  return typeof value === "string" && !/[\x00-\x1f]/.test(value) ? value.trim().slice(0, max) : "";
}

export async function fetchStreamFreeGames(now = new Date(), { fetcher = fetch } = {}) {
  try {
    const catalog = await readJson(fetcher, "/api/v1/streams");
    if (!Array.isArray(catalog.streams) || catalog.streams.length > 200) throw new Error("invalid catalog");
    const cutoff = now.getTime();
    const candidates = catalog.streams.filter(row => row && row.is_external === false &&
      Object.hasOwn(SPORTS, row.category) && typeof row.stream_key === "string" && KEY.test(row.stream_key) &&
      Number.isSafeInteger(row.match_timestamp) && row.match_timestamp * 1000 >= cutoff - 8 * 3600_000 &&
      row.match_timestamp * 1000 <= cutoff + 15 * 60_000 && safeLabel(row.name) &&
      boundEmbed(row.iframe, row.category, row.stream_key));
    const games = [];
    let next = 0;
    let failures = 0;
    await Promise.all(Array.from({ length: Math.min(6, candidates.length) }, async () => {
      while (next < candidates.length) {
        const row = candidates[next++];
        try {
          const response = await readJson(fetcher, `/api/v1/sources/${row.stream_key}`);
          if (response.stream_key !== row.stream_key || !Array.isArray(response.sources) ||
              response.sources.length > 32) throw new Error("invalid source list");
          const sources = [];
          for (const variant of response.sources) {
            if (variant?.live !== true) continue;
            const embedUrl = boundEmbed(variant.url, row.category, row.stream_key);
            if (!embedUrl || sources.some(source => source.embedUrl === embedUrl)) continue;
            const quality = typeof variant.quality === "string" && Object.hasOwn(QUALITY_HEIGHTS, variant.quality)
              ? QUALITY_HEIGHTS[variant.quality] : null;
            if (quality != null && quality < 720) continue;
            sources.push({
              name: `StreamFree • ${quality ? variant.quality : "Live"}`,
              provider: "StreamFree",
              embedProvider: "StreamFree",
              embedUrl,
              url: "",
              headers: { Referer: `${ORIGIN}/` },
              ...(typeof quality === "number" ? { maxHeight: quality, hd: quality >= 720 } : {}),
              availableBeforeKickoff: true,
            });
            if (sources.length === 4) break;
          }
          if (sources.length) {
            games.push({
              id: `streamfree-${row.category}-${row.stream_key}`,
              provider: "StreamFree",
              sourceId: row.stream_key,
              title: safeLabel(row.name),
              league: safeLabel(row.league, 60) || SPORTS[row.category],
              sport: SPORTS[row.category],
              startsAt: new Date(row.match_timestamp * 1000).toISOString(),
              status: "live",
              awayTeam: safeLabel(row.team1?.name),
              homeTeam: safeLabel(row.team2?.name),
              sources,
            });
          }
        } catch {
          failures++;
        }
      }
    }));
    return {
      games: games.sort((a, b) => a.id.localeCompare(b.id)),
      catalogCount: catalog.streams.length,
      error: failures ? "One or more StreamFree source lists could not be read." : "",
    };
  } catch {
    return { games: [], catalogCount: 0, error: "StreamFree catalog unavailable." };
  }
}
