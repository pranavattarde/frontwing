import { useEffect, useState } from "react";
import { getBackendUrl } from "./api";

const cache = new Map();
const pending = new Map();
function read(path) {
  const cached = cache.get(path);
  if (cached && Date.now() - cached.time < 60_000)
    return Promise.resolve(cached.value);
  if (!pending.has(path)) {
    const request = fetch(getBackendUrl() + "/sessions/" + path)
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok)
          throw new Error(
            body.error || "The timing archive could not be reached.",
          );
        if (!body.pending) {
          if (cache.size >= 32) cache.delete(cache.keys().next().value);
          cache.set(path, { value: body, time: Date.now() });
        }
        return body;
      })
      .finally(() => pending.delete(path));
    pending.set(path, request);
  }
  return pending.get(path);
}

export function useRaceData(path, refresh = false) {
  const [state, setState] = useState(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!path) return;
    let active = true,
      timer;
    async function load() {
      try {
        const value = await read(path);
        if (!active) return;
        if (value.pending) {
          timer = setTimeout(load, 4000);
          return;
        }
        setState({ path, value });
        if (refresh) timer = setTimeout(load, 300_000);
      } catch (e) {
        if (active) setState({ path, error: e.message });
      }
    }
    load();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [path, refresh, attempt]);
  return {
    ...(state?.path === path ? state : {}),
    retry() {
      cache.delete(path);
      setState(null);
      setAttempt((n) => n + 1);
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
