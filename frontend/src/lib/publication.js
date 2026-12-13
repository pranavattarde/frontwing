import { useEffect, useState } from "react";

const interval = 5 * 60_000;

// A trace can arrive after the race timing revision. Only invalidate the
// affected driver/lap, ignoring retries that produced no new measurements.
export function traceVersion(revision, row) {
  return encodeURIComponent([
    revision, row.car, row.position, row.last_car_success, row.last_position_success,
  ].join(":"));
}

// Schedule snapshots and editorial batches have a 12-hour freshness window
// at the gateway. A successful HTTP response can still contain a stored copy.
export function staleFeed(value, now) {
  if (!value) return false;
  const checked = Date.parse(value.last_updated);
  return value.freshness === "stale" ||
    value.refresh_status === "stale" ||
    value.status === "cached_fallback" ||
    (Number.isFinite(checked) && now - checked >= 12 * 3600_000);
}

// Poll after the last request settles. A tab restored from sleep or the back/
// forward cache should see corrections without waiting for the next timer.
export function watchPublication(read, receive, fail, refresh = true) {
  const controller = new AbortController();
  const { signal } = controller;
  let busy = false, timer, failures = 0, pending = 0, done = false;
  function schedule(ms) {
    if (!signal.aborted && !document.hidden)
      timer = setTimeout(load, ms);
  }
  async function load() {
    clearTimeout(timer);
    if (busy || signal.aborted || document.hidden || done) return;
    busy = true;
    try {
      const value = await read(signal);
      if (signal.aborted) return;
      if (value?.pending) {
        // A worker is already preparing this request. Never cache the placeholder.
        pending++;
        if (pending === 7) fail("The timing archive is still preparing this data. Retrying automatically.");
        // Both selected laps share a 40-request budget over 15 minutes.
        schedule(Math.min(4_000 * 2 ** (pending - 1), 90_000));
        return;
      }
      if (!value) throw new Error("No current data returned.");
      failures = pending = 0;
      receive(value);
      done = !refresh;
      if (refresh) schedule(interval);
    } catch (error) {
      if (signal.aborted) return;
      fail(error.message || "The timing service could not be reached.");
      if (refresh) schedule(Math.min(30_000 * 2 ** failures++, interval));
      // One-off lap/forecast reads can recover when the network returns.
      // Their successful values remain pinned until a revision changes.
    } finally {
      busy = false;
    }
  }
  function restore(event) {
    if (event.persisted) load();
  }
  document.addEventListener("visibilitychange", load);
  window.addEventListener("online", load);
  window.addEventListener("pageshow", restore);
  load();
  return () => {
    controller.abort();
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", load);
    window.removeEventListener("online", load);
    window.removeEventListener("pageshow", restore);
  };
}

export function usePublication(key, read, refresh = true) {
  const [state, setState] = useState(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!key) return;
    return watchPublication(
      (signal) => read(key, signal),
      (value) => setState({ key, value }),
      (error) => setState((old) => ({
        key,
        value: old?.key === key ? old.value : null,
        error,
      })),
      refresh,
    );
  }, [key, read, refresh, attempt]);
  return {
    ...(state?.key === key ? state : {}),
    loading: state?.key !== key || !!state?.loading,
    retry() {
      setState((old) => old?.key === key && old.value ? { ...old, loading: true } : null);
      setAttempt((n) => n + 1);
    },
  };
}
