import { get } from "node:https";

const ORIGIN = "https://sportsbite.org";
const EMBED_ORIGIN = "https://embed.sportsbite.org";
const EVENT_ID = /^evt-[a-z0-9]{1,64}$/;
const PAGE_LIMIT = 100;
const MAX_PAGES = 4;
const MAX_BYTES = 1_000_000;
const SPORT_LABELS = { football: "Soccer", "american-football": "Football", "ice-hockey": "Hockey" };
const QUALITY_HEIGHTS = new Map([["SD", 480], ["HD", 720], ["FHD", 1080], ["4K", 2160]]);
const SERVER_SUFFIX = "?server=";

function label(value, limit = 180) {
  return typeof value === "string" && !/[\x00-\x1f]/.test(value) ? value.trim().slice(0, limit) : "";
}

export function sportsBiteSources(event) {
  if (!EVENT_ID.test(event.id ?? "")) return [];
  const base = `${EMBED_ORIGIN}/schedule-embed/embed/${event.id}`;
  if (event.embed_url !== base) return [];
  const sources = [];
  function add(embedUrl, name, quality) {
    if (sources.some(source => source.embedUrl === embedUrl)) return;
    const maxHeight = QUALITY_HEIGHTS.get(quality);
    sources.push({
      name: `SportsBite • ${name}`,
      provider: "SportsBite",
      embedProvider: "SportsBite",
      embedUrl,
      url: "",
      ...(maxHeight ? { maxHeight, hd: maxHeight >= 720 } : {}),
    });
  }
  for (const stream of Array.isArray(event.streams) ? event.streams.slice(0, 20) : []) {
    const url = stream?.stable_embed_url;
    if (typeof url !== "string" || !url.startsWith(base + SERVER_SUFFIX)) continue;
    const server = url.slice(base.length + SERVER_SUFFIX.length);
    if (!/^[1-9][0-9]{0,2}$/.test(server)) continue;
    add(url, `Server ${server}`, stream.quality);
    if (sources.length === 4) break;
  }
  if (!sources.length) add(base, "Live");
  return sources;
}

function requestSchedule(url, signal) {
  // Use a server-side HTTPS request for the public JSON endpoint.
  return new Promise((resolve, reject) => {
    get(url, { signal, headers: { Accept: "application/json" } }, resolve).on("error", reject);
  });
}

async function readPage(request, page, signal) {
  const response = await request(`${ORIGIN}/api/schedule?status=live&limit=${PAGE_LIMIT}&page=${page}`, signal);
  if (response.statusCode !== 200) {
    response.destroy();
    throw new Error(`HTTP ${response.statusCode}`);
  }
  const chunks = [];
  let length = 0;
  for await (const chunk of response) {
    length += chunk.byteLength;
    if (length > MAX_BYTES) throw new Error("response too large");
    chunks.push(chunk);
  }
  const data = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  if (!Array.isArray(data.events) || data.events.length > PAGE_LIMIT) throw new Error("invalid events");
  return data;
}

export async function fetchSportsBiteGames({ request = requestSchedule } = {}) {
  const games = new Map();
  let catalogCount = 0;
  const signal = AbortSignal.timeout(8_000);
  try {
    for (let page = 1; page <= MAX_PAGES; page++) {
      const data = await readPage(request, page, signal);
      catalogCount += data.events.length;
      for (const event of data.events) {
        if (event?.status !== "live") continue;
        const title = label(event.title);
        const start = Date.parse(event.starts_at);
        const sportKey = label(event.sport, 60);
        if (!title || !Number.isFinite(start) || !/^[a-z]+(?:-[a-z]+)*$/.test(sportKey)) continue;
        const sources = sportsBiteSources(event);
        if (!sources.length) continue;
        const sport = Object.hasOwn(SPORT_LABELS, sportKey) ? SPORT_LABELS[sportKey]
          : sportKey.split("-").map(word => word[0].toUpperCase() + word.slice(1)).join(" ");
        const id = `sportsbite-${event.id}`;
        games.set(id, {
          id, title, sport, sources,
          provider: "SportsBite",
          sourceId: event.id,
          league: label(event.tournament?.name, 60) || sport,
          startsAt: new Date(start).toISOString(),
          status: "live",
          awayTeam: label(event.teams?.away?.name),
          homeTeam: label(event.teams?.home?.name),
        });
      }
      if (!Number.isSafeInteger(data.pagination?.pages) || page >= data.pagination.pages) break;
    }
    return { games: [...games.values()], catalogCount, error: "" };
  } catch (error) {
    return { games: [...games.values()], catalogCount, error: `SportsBite catalog unavailable: ${error.message}` };
  }
}
