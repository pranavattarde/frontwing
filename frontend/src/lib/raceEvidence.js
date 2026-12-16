import { usePublication } from "./publication";
import { getBackendUrl } from "./api";
import { withArchive } from "./publicArchive";

const cache = new Map();
const pending = new Map();
function read(path, dynamic = false) {
  const cached = cache.get(path);
  if (!dynamic && cached && Date.now() - cached.time < 60_000)
    return Promise.resolve(cached.value);
  if (!pending.has(path)) {
    // Coalesce concurrent subscribers. A component unmount must not cancel
    // another component's copy of the same request.
    const request = withArchive("sessions/" + path, () => fetch(getBackendUrl() + "/sessions/" + path, {
      cache: "no-cache",
      signal: AbortSignal.timeout(160_000),
    })
      .then(async (response) => {
        const body = await response.json().catch(() => null);
        if (!response.ok)
          throw Object.assign(new Error(
            body?.error || body?.message || "The timing archive could not be reached.",
          ), { status: response.status });
        if (body && !body.pending && !body.stale && !dynamic) {
          if (cache.size >= 32) cache.delete(cache.keys().next().value);
          cache.set(path, { value: body, time: Date.now() });
        }
        return body;
      }))
      .finally(() => pending.delete(path));
    pending.set(path, request);
  }
  return pending.get(path);
}

const readLatest = (path) => read(path, true);
const readSnapshot = (path) => read(path);
export function useRaceData(path, refresh = path?.endsWith("/evidence")) {
  const record = usePublication(path, refresh ? readLatest : readSnapshot, refresh);
  return {
    ...record,
    path,
    retry() {
      cache.delete(path);
      record.retry();
    },
  };
}

export function comparisonPath(id, a, la, b, lb, m = 0) {
  const query = new URLSearchParams({ a, la, b, lb, m: String(Math.round(m)) });
  return "/ghost-battle/" + encodeURIComponent(id) + "/laps?" + query;
}

export function atPoint(rows, value, key = 0) {
  let low = 0,
    high = rows.length - 1;
  if (value <= rows[low][key]) return rows[low];
  if (value >= rows[high][key]) return rows[high];
  while (high - low > 1) {
    const mid = (low + high) >>> 1;
    if (rows[mid][key] <= value) low = mid;
    else high = mid;
  }
  const a = rows[low],
    b = rows[high];
  const fraction = (value - a[key]) / (b[key] - a[key]);
  return a.map((v, i) =>
    key === 0 && a.length === 5 && i === 4 ? v : v + (b[i] - v) * fraction,
  );
}
