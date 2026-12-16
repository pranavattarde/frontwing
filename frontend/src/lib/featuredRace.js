import { getBackendUrl } from "./api";
import { withArchive } from "./publicArchive";

const cacheKey = "frontwing:public-race-feature:v1";
const day = 86_400_000;

export function cachedFeature() {
  try {
    const entry = JSON.parse(localStorage.getItem(cacheKey));
    if (entry?.data?.id && Date.now() - entry.time < day) return entry.data;
  } catch {
    /* A privacy setting can disable storage. */
  }
  return null;
}

async function get(path, signal) {
  const response = await fetch(getBackendUrl() + path, { signal, cache: "no-cache" });
  if (!response.ok)
    throw Object.assign(new Error("The race archive is temporarily unavailable."), { status: response.status });
  return response.json();
}

// Older gateway builds expose the two verified crossings through the race catalogue.
// Never generate intermediate timing samples from the endpoints.
async function fromCatalogue(signal) {
  const session = await withArchive("sessions/latest/briefing", () => get("/sessions/latest/briefing", signal), signal);
  const catalogue = session.archiveThrough ? {} : await get(
    "/sessions/" + encodeURIComponent(session.id) + "/evidence",
    signal,
  ).catch((error) => {
    if (signal.aborted) throw error;
    // A new classification can be published before the timing index.
    return {};
  });
  const moment = catalogue.moments?.[0];
  return {
    id: session.id,
    year: session.year,
    name: session.name,
    round: session.round,
    date: session.date,
    stale: session.stale || catalogue.stale,
    archiveThrough: session.archiveThrough,
    moment,
    surnames: Object.fromEntries(
      (session.drivers || []).map((d) => [
        d.code,
        d.name?.split(" ").at(-1) || d.code,
      ]),
    ),
    source: catalogue.source,
    crossings: moment
      ? [
          { lap: moment.first, lead: moment.before },
          { lap: moment.last, lead: moment.after },
        ]
      : [],
  };
}

export async function fetchFeaturedRace(signal) {
  let feature;
  try {
    feature = await get("/sessions/latest/feature", signal);
    if (!feature?.id) throw new Error("No race feature published.");
  } catch (error) {
    if (signal.aborted) throw error;
    feature = await fromCatalogue(signal);
  }
  if (feature.stale) {
    const saved = cachedFeature();
    return saved?.date >= feature.date ? { ...saved, stale: true } : feature;
  }
  try {
    localStorage.setItem(
      cacheKey,
      JSON.stringify({ time: Date.now(), data: feature }),
    );
  } catch {
    /* The briefing works without local storage. */
  }
  return feature;
}
