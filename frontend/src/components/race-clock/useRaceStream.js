import { useEffect, useMemo, useState } from "react";
import { getBackendUrl } from "@/lib/api";
import { alignRaceRoll } from "../ghost-battle/replayKinematics";
import { chunkIndex, describeSegment } from "./raceTime";
import {
  approachingBoundary,
  canLookAhead,
  readDocument,
  verifyWindow,
} from "./recording";

export function readRecording(session, signal, part) {
  const path =
    getBackendUrl() +
    "/sessions/" +
    encodeURIComponent(session) +
    "/replay" +
    (part == null ? "" : "/" + part);
  return readDocument(path, session, signal);
}

function lookAheadEnabled() {
  return canLookAhead(navigator.connection, document.hidden, navigator.onLine);
}

export function useRaceStream(index, time, playing, speed) {
  const manifest = index.manifest;
  const number = chunkIndex(manifest, time);
  // A fresh index owns its own map even before effects run. Never expose a
  // previous race's window while React is switching to a revised manifest.
  const { pending, phases, cache } = useMemo(
    () => ({ pending: new Map(), phases: new Map(), cache: new Map() }),
    [index],
  );
  const [enabled, setEnabled] = useState(lookAheadEnabled);
  const [version, bump] = useState(0);
  const [error, setError] = useState(null);
  const current = cache.get(number);
  const next = Boolean(
    current &&
    playing &&
    enabled &&
    approachingBoundary(manifest, number, time, speed),
  );
  useEffect(() => {
    const life = new AbortController();
    const opts = { signal: life.signal };
    const update = () => setEnabled(lookAheadEnabled());
    window.addEventListener("online", update, opts);
    window.addEventListener("offline", update, opts);
    document.addEventListener("visibilitychange", update, opts);
    navigator.connection?.addEventListener?.("change", update, opts);
    return () => {
      life.abort();
      for (const req of pending.values()) req.abort();
      pending.clear();
      cache.clear();
      phases.clear();
    };
  }, [pending, cache, phases]);
  useEffect(() => {
    const wanted = next ? number + 1 : number;
    for (const [n, req] of pending)
      if (n !== wanted) {
        req.abort();
        pending.delete(n);
      }
    // Hold one neighbour for a quick rewind or upcoming playback. Discard
    // raw XY and car tuples after decoding instead of retaining both copies.
    for (const n of cache.keys())
      if (n !== number && (next ? n !== wanted : Math.abs(n - number) > 1))
        cache.delete(n);
    if (pending.has(wanted) || cache.has(wanted)) return;
    // A rejected prefetch has already exhausted its retry budget. Do not
    // spend the same budget again when it becomes the visible window.
    if (error?.index === index && error.n === wanted) return;
    function request() {
      if (next && !lookAheadEnabled()) return;
      const req = new AbortController();
      pending.set(wanted, req);
      readRecording(manifest.session_id, req.signal, wanted)
        .then((data) => {
          if (req.signal.aborted) return;
          verifyWindow(manifest, wanted, data);
          const drivers = describeSegment(index, data);
          for (const driver of drivers) {
            driver.raceRoll = alignRaceRoll(
              driver,
              index.circuit.units_per_metre,
              data,
              phases,
            );
          }
          const { drivers: _raw, ...metadata } = data;
          cache.set(wanted, { data: metadata, drivers });
          bump((v) => v + 1);
        })
        .catch((e) => {
          if (!req.signal.aborted)
            setError({
              index,
              n: wanted,
              message: e.message,
              revised: e.revised,
            });
        })
        .finally(() => {
          if (pending.get(wanted) === req) pending.delete(wanted);
        });
    }
    // Coalesce timeline drag events. A prefetch promoted to foreground
    // keeps the same request and any pending archive job.
    const id = setTimeout(request, 130);
    return () => clearTimeout(id);
  }, [number, next, error, manifest, index, cache, pending, phases]);
  const failed = !current && error?.n === number && error.index === index;
  return {
    number,
    drivers: current?.drivers || [],
    data: current?.data,
    ready: Boolean(current),
    version,
    error: failed ? error.message : null,
    revised: failed && error.revised,
    retry: () => setError(null),
  };
}
