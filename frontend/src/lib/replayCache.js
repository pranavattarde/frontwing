import { decodeReplay, encodeReplay } from "./replayCacheCodec.js";

const day = 86_400_000;
const retention = 3 * day;
const limit = 8; // at most 8 MiB of encoded telemetry

function codec(action, value) {
  if (!globalThis.Worker)
    return action === "encode" ? encodeReplay(value) : decodeReplay(value);
  return new Promise((resolve) => {
    const worker = new Worker(
      new URL("./replayCache.worker.js", import.meta.url),
      { type: "module" },
    );
    const finish = (result) => {
      clearTimeout(timer);
      worker.terminate();
      resolve(result);
    };
    // Background writes may be CPU-throttled. A read stays on the critical path.
    const timer = setTimeout(() => finish(null), action === "encode" ? 15000 : 2500);
    worker.onmessage = ({ data }) => finish(data);
    worker.onerror = () => finish(null);
    worker.postMessage(
      { action, value },
      action === "decode" ? [value.bytes] : [],
    );
  });
}

// IndexedDB can be blocked, out of quota or disabled. Never hold a usable
// network response hostage to storage. Evict by age in the write transaction
// so two tabs writing simultaneously can't overshoot the byte budget.
function access(key, entry) {
  return new Promise((resolve) => {
    const request = indexedDB.open("frontwing-public-laps", 1);
    let finished = false;
    const finish = (result) => {
      clearTimeout(timer);
      finished = true;
      resolve(result);
    };
    const timer = setTimeout(() => finish(null), entry ? 6000 : 900);
    request.onerror = request.onblocked = () => finish(null);
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore("laps", {
        keyPath: "key",
      });
      store.createIndex("age", "savedAt");
    };
    request.onsuccess = () => {
      const db = request.result;
      if (finished) return db.close();
      const tx = db.transaction("laps", entry ? "readwrite" : "readonly");
      db.close();
      const store = tx.objectStore("laps");
      tx.onabort = () => finish(null);
      if (!entry) {
        const get = store.get(key);
        tx.oncomplete = () => finish(get.result);
        return;
      }
      store.put({ key, ...entry });
      let count = 0;
      const newest = store.index("age").openKeyCursor(null, "prev");
      newest.onsuccess = () => {
        const row = newest.result;
        if (!row) return;
        if (++count > limit || row.key < Date.now() - retention)
          store.delete(row.primaryKey);
        row.continue();
      };
      tx.oncomplete = () => finish(true);
    };
  });
}

const disk = {
  async read(key) {
    if (!globalThis.indexedDB) return null;
    const entry = await access(key);
    if (!entry || Date.now() - entry.savedAt >= retention) return null;
    const data = await codec("decode", entry);
    return { savedAt: entry.savedAt, data };
  },
  async write(key, data, savedAt) {
    if (!globalThis.indexedDB) return;
    const packed = await codec("encode", data);
    if (packed) await access(key, { savedAt, ...packed });
  },
};

function complete(data, session, drivers) {
  const path = data?.circuit?.centerline;
  return (
    data?.status === "success" &&
    data.session_id === session &&
    !data.stale &&
    data.freshness !== "stale" &&
    !data.pending &&
    !data.incomplete &&
    !data.unavailable_drivers?.length &&
    Array.isArray(path) &&
    path.length >= 3 &&
    path.every(
      (p) => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite),
    ) &&
    Array.isArray(data.drivers) &&
    data.drivers.length === drivers.length &&
    drivers.every((code) =>
      data.drivers.some(
        (d) =>
          d?.code === code &&
          d.lap_time_s > 0 &&
          !d.car_samples &&
          Array.isArray(d.telemetry) &&
          d.telemetry.length >= 10 &&
          d.telemetry.every(
            (p, i, a) =>
              p &&
              [p.t, p.x, p.y, p.z].every(Number.isFinite) &&
              (!i || a[i - 1].t < p.t),
          ),
      ),
    )
  );
}

// The gateway keeps current-season comparisons for 5 minutes and historic
// ones for an hour. Anchor freshness to the original fetch when available.
export async function cachedReplay(
  session,
  drivers,
  load,
  { signal, refresh = false } = {},
  cache = disk,
) {
  signal?.throwIfAborted();
  const key = JSON.stringify([session, drivers]);
  const saved = await cache.read(key).catch(() => null);
  signal?.throwIfAborted();
  const now = Date.now();
  const age = now - saved?.savedAt;
  const usable =
    age >= 0 && age < retention && complete(saved.data, session, drivers);
  const lifetime =
    Number(session.slice(0, 4)) >= new Date(now).getUTCFullYear()
      ? 300_000
      : 3_600_000;
  if (!refresh && usable && age < lifetime)
    return { ...saved.data, savedAt: saved.savedAt };
  try {
    const data = await load();
    signal?.throwIfAborted();
    if (complete(data, session, drivers)) {
      const fetched = Date.parse(data.fetched_at);
      const savedAt = Number.isFinite(fetched) ? Math.min(fetched, now) : now;
      if (now - savedAt < retention)
        void cache.write(key, data, savedAt).catch(() => {});
    }
    return data;
  } catch (error) {
    signal?.throwIfAborted();
    if (
      !usable ||
      refresh ||
      !(
        error.status >= 500 ||
        error.name === "TimeoutError" ||
        error instanceof TypeError
      )
    )
      throw error;
    return {
      ...saved.data,
      savedAt: saved.savedAt,
      stale: true,
      freshness: "stale",
    };
  }
}
