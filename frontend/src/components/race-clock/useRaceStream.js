import { useEffect, useRef, useState } from "react";
import { getBackendUrl } from "@/lib/api";
import { alignRaceRoll } from "../ghost-battle/replayKinematics";
import { chunkIndex, describeSegment } from "./raceTime";

function pause(signal, ms) {
  return new Promise((resolve, reject) => {
    const cancel = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", cancel);
      resolve();
    }, ms);
    signal.addEventListener("abort", cancel, { once: true });
  });
}

export async function readRecording(session, signal, part) {
  const path =
    getBackendUrl() +
    "/sessions/" +
    encodeURIComponent(session) +
    "/replay" +
    (part == null ? "" : "/" + part);
  for (let i = 0; i < 30; i++) {
    signal.throwIfAborted();
    const res = await fetch(path, { signal, cache: "no-cache" });
    if (res.status === 429)
      throw Error("The timing service is busy. Retry shortly.");
    const body = await res.json().catch(() => ({}));
    if (res.ok && !body.pending && body.session_id === session) return body;
    if (!body.pending && !(i < 2 && res.status >= 500))
      throw Error(body.error || "Race recording unavailable.");
    await pause(
      signal,
      Math.min(8, Math.max(3, Number(body.retry_after) || 3)) * 1000,
    );
  }
  throw Error("The archive is taking longer than usual. Retry to resume.");
}

export function useRaceStream(index, time, playing) {
  const manifest = index.manifest;
  const number = chunkIndex(manifest, time);
  const pending = useRef(new Map()),
    phases = useRef(new Map()),
    cache = useRef(new Map());
  const [version, bump] = useState(0);
  const [error, setError] = useState(null);
  const [attempt, retry] = useState(0);
  const next =
    playing &&
    time >= (number + 0.4) * manifest.chunk_s &&
    (number + 1) * manifest.chunk_s < manifest.duration_s;
  useEffect(
    () => () => {
      for (const req of pending.current.values()) req.abort();
      pending.current.clear();
      cache.current.clear();
      phases.current.clear();
    },
    [index],
  );
  useEffect(() => {
    const wanted = next ? [number, number + 1] : [number];
    for (const [n, req] of pending.current)
      if (!wanted.includes(n)) {
        req.abort();
        pending.current.delete(n);
      }
    for (const n of cache.current.keys())
      if (Math.abs(n - number) > 1) cache.current.delete(n);
    function request(n) {
      if (pending.current.has(n) || cache.current.has(n)) return;
      const req = new AbortController();
      pending.current.set(n, req);
      readRecording(manifest.session_id, req.signal, n)
        .then((data) => {
          if (req.signal.aborted) return;
          if (data.index !== n || data.revision !== manifest.revision)
            throw Error("Recording revised. Reload to sync timing.");
          const drivers = describeSegment(index, data);
          for (const driver of drivers) {
            driver.raceRoll = alignRaceRoll(
              driver,
              index.circuit.units_per_metre,
              data,
              phases.current,
            );
          }
          cache.current.set(n, { data, drivers });
          bump((v) => v + 1);
        })
        .catch((e) => {
          if (!req.signal.aborted) setError({ n, message: e.message });
        })
        .finally(() => {
          if (pending.current.get(n) === req) pending.current.delete(n);
        });
    }
    const id = setTimeout(() => wanted.forEach(request), 130);
    return () => clearTimeout(id);
  }, [number, next, attempt, manifest, index]);
  const { data, drivers = [] } = cache.current.get(number) || {};
  return {
    number,
    drivers,
    data,
    ready: Boolean(data),
    version,
    error: !data && error?.n === number ? error.message : null,
    retry: () => {
      setError(null);
      retry((i) => i + 1);
    },
  };
}
