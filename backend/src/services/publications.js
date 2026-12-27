const { randomUUID, createHash } = require('node:crypto');
const { redisClient } = require('../config/redis');

const VERSION = 'frontwing:public:v1:version';
const MAX_AGE = 30 * 86400;

// This store is exclusively for the unauthenticated sports read models.
// One generation fences old readers, including requests running on another node.
function publicStore(redis, now = Date.now) {
  const local = new Map();
  const pending = new Map();
  let epoch = 'initial';
  let dirty = false;
  function remember(key, item) {
    local.delete(key);
    if (local.size >= 100) local.delete(local.keys().next().value);
    local.set(key, item);
  }

  async function publish() {
    if (!redis?.isReady || !dirty) return;
    const writing = epoch;
    try {
      await redis.set(VERSION, writing);
      if (writing === epoch) dirty = false;
    } catch { /* Retry publishing the invalidation on the next read. */ }
  }
  async function invalidatePublic() {
    dirty = true;
    epoch = randomUUID();
    await publish();
  }

  async function readPublic(name, load, ttlSeconds = 1800) {
    const hash = createHash('sha256').update(name).digest('hex');
    const key = 'frontwing:public:v1:' + hash;
    await publish();
    const started = epoch;
    let shared = false;
    if (redis?.isReady && !dirty) {
      try {
        const version = await redis.get(VERSION);
        if (started === epoch && !dirty) {
          epoch = version || 'initial';
          shared = true;
        }
      } catch { /* Retain a short local cache during Redis outages. */ }
    }
    const version = epoch;
    const job = version + ':' + hash;
    if (pending.has(job)) return pending.get(job);
    const task = (async () => {
      let previous = local.get(key);
      const fresh = item => item?.value && item.version === version &&
        now() - item.saved < 1000 * (shared ? ttlSeconds : Math.min(300, ttlSeconds));
      if (fresh(previous)) return previous.value;
      if (shared) {
        try {
          const entry = JSON.parse(await redis.get(key));
          if ((entry?.value || entry?.value === null) && epoch === version && (!previous || entry.saved >= previous.saved)) {
            previous = entry;
            remember(key, entry);
            if (fresh(entry)) return entry.value;
          }
        } catch { /* Read through on a miss, eviction or invalid JSON. */ }
      }
      let value;
      try { value = await load(version); }
      catch (err) {
        if (err.status && err.status < 500) throw err;
        if (previous?.value && now() - previous.saved < 1000 * MAX_AGE)
          return { ...previous.value, stale: true, freshness: 'stale' };
        throw err;
      }
      // A definitive miss replaces an old fallback across gateways. The null
      // marker is never fresh, so a corrected result can appear immediately.
      const withdrawn = value === null && previous?.value;
      if ((withdrawn || (value && !value.stale && value.freshness !== 'stale')) && epoch === version) {
        const entry = { value, version, saved: now() };
        remember(key, entry);
        if (shared) {
          try { await redis.set(key, JSON.stringify(entry), { EX: MAX_AGE }); }
          catch { /* The local copy remains usable. */ }
        }
      }
      return value;
    })();
    pending.set(job, task);
    try { return await task; } finally { pending.delete(job); }
  }
  return { readPublic, invalidatePublic };
}
module.exports = { publicStore, ...publicStore(redisClient) };
