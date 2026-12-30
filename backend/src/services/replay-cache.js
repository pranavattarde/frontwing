const { promisify } = require('node:util');
const { randomUUID } = require('node:crypto');
const compress = promisify(require('node:zlib').gzip);
const decompress = promisify(require('node:zlib').gunzip);

// Public timing and race documents only. Each layer uses the original absolute
// expiry, so reading a cached copy never extends its freshness window.
function replayCache(redis, { budget = 12 * 1024 * 1024, now = Date.now } = {}) {
  const local = new Map();
  const pending = new Map();
  const versions = new Map();
  const checking = new Map();
  let used = 0;

  // Publishers replace a whole generation. A slow read of the previous
  // revision can finish, but cannot refill the new generation.
  function versionKey(session) {
    return 'race-public:v2:revision:' + session;
  }
  function track(session, version) {
    if (!versions.has(session) && versions.size >= 512) versions.delete(versions.keys().next().value);
    versions.set(session, version);
    return version;
  }
  async function publish(session, version) {
    if (!redis?.isReady) return;
    try {
      await redis.setEx(versionKey(session), 7 * 86400, version.token);
      version.unsynced = false;
    } catch { /* Reconnects will retry before reading a shared entry. */ }
  }
  async function checkRevision(session) {
    const known = versions.get(session);
    if (redis?.isReady) {
      try {
        if (known?.unsynced) {
          await publish(session, known);
          if (known.unsynced) return known.id;
        }
        // Also honor explicit session reloads without polling Postgres for data_revision.
        const [published, manual] = await redis.mGet([versionKey(session), 'revision:' + session]);
        if (known !== versions.get(session)) return versions.get(session)?.id || '0:0';
        const token = published || known?.token || '0';
        return track(session, { token, id: token + ':' + (manual || '0') }).id;
      } catch { /* Keep this process's last known generation. */ }
    }
    return versions.get(session)?.id || '0:0';
  }
  function generation(session) {
    if (!session) return '';
    if (!checking.has(session)) {
      const check = checkRevision(session).finally(() => {
        if (checking.get(session) === check) checking.delete(session);
      });
      checking.set(session, check);
    }
    return checking.get(session);
  }
  async function invalidate(session) {
    if (!session) return;
    const token = randomUUID();
    checking.delete(session);
    await publish(session, track(session, { token, id: token + ':0', unsynced: true }));
  }
  function remember(key, entry) {
    if (entry.data.length > budget) return;
    used -= local.get(key)?.data.length || 0;
    local.delete(key);
    while (used + entry.data.length > budget) {
      const oldest = local.keys().next().value;
      used -= local.get(oldest).data.length;
      local.delete(oldest);
    }
    used += entry.data.length;
    local.set(key, entry);
  }
  async function lookup(key) {
    const hit = local.get(key);
    if (hit && hit.expires > now()) return hit;
    if (redis?.isReady) {
      try {
        const entry = JSON.parse(await redis.get(key));
        if (entry?.staleUntil > now() && (!hit || entry.expires > hit.expires)) {
          entry.data = Buffer.from(entry.data, 'base64');
          remember(key, entry);
          return entry;
        }
      } catch { /* Redis is optional. */ }
    }
    return hit;
  }
  async function forgetMissing(key, status) {
    if (status !== 404 && status !== 410) return;
    used -= local.get(key)?.data.length || 0;
    local.delete(key);
    if (redis?.isReady) {
      try { await redis.del(key); } catch { /* The local copy has been removed. */ }
    }
  }
  async function store(key, seconds, body, { staleFor = 3600, valid } = {}) {
    if (!body || body.error || body.status === 'error' || body.pending || body.incomplete || body.timing_only || body.stale ||
        body.unavailable_drivers?.length || body.position === false || body.freshness === 'stale' ||
        (valid && !valid(body))) return { status: 200, body };
    const data = await compress(Buffer.from(JSON.stringify(body)), { level: 4 });
    const expires = now() + seconds * 1000;
    const entry = { data, expires, staleUntil: expires + staleFor * 1000 };
    remember(key, entry);
    if (redis?.isReady && data.length <= 1024 * 1024) {
      try {
        await redis.setEx(key, seconds + staleFor, JSON.stringify({ ...entry, data: data.toString('base64') }));
      } catch { /* Still available to this worker. */ }
    }
    return { status: 200, data, expires };
  }
  async function read(key, seconds, fetchData, options) {
    const hit = await lookup(key);
    if (hit && hit.expires > now()) return { status: 200, data: hit.data, expires: hit.expires };
    let result;
    try {
      result = await fetchData();
    } catch (error) {
      if (hit) await forgetMissing(key, error.status);
      if (!hit || hit.staleUntil <= now() || error.status < 500) throw error;
      return { status: 200, data: hit.data, stale: true };
    }
    if (result.status >= 500 && hit?.staleUntil > now()) return { status: 200, data: hit.data, stale: true };
    if (hit) await forgetMissing(key, result.status);
    if (result.status !== 200) return result;
    return store(key, seconds, result.body, options);
  }
  async function cacheKey(id, session, dependency) {
    const version = await generation(session);
    const revision = dependency ? [version, await generation(dependency)] : version;
    return 'race-public:v2:data:' + JSON.stringify([session, revision, id]);
  }
  const cache = async (id, ttl, load, options = {}) => {
    const key = await cacheKey(id, options.session, options.dependency);
    if (!pending.has(key)) pending.set(key, read(key, ttl, load, options).finally(() => pending.delete(key)));
    return pending.get(key);
  };
  cache.invalidate = invalidate;
  cache.put = async (id, ttl, body, options = {}) => store(await cacheKey(id, options.session, options.dependency), ttl, body, options);
  cache.json = async (id, ttl, load, options) => {
    const result = await cache(id, ttl, async () => ({ status: 200, body: await load() }), options);
    return decode(result);
  };
  return cache;
}

async function decode(entry) {
  if (!entry.data) return entry.body;
  const body = JSON.parse(await decompress(entry.data));
  return entry.stale ? { ...body, stale: true, freshness: 'stale' } : body;
}

async function sendDocument(req, res, entry, { privateResponse = false } = {}) {
  res.vary('Accept-Encoding');
  if (!entry.data || entry.stale) {
    res.set('Cache-Control', 'no-store');
    if (entry.stale) res.set('X-FrontWing-Cache', 'stale');
    if (entry.body?.pending) res.set('Retry-After', '3');
    return res.status(entry.status).json(await decode(entry));
  }
  const maxAge = Math.max(0, Math.min(10, Math.floor((entry.expires - Date.now()) / 1000)));
  res.type('json').set('Cache-Control', privateResponse ? 'no-store' : 'public, max-age=' + maxAge + ', must-revalidate');
  if (req.acceptsEncodings('gzip', 'identity') === 'gzip' && req.headers['accept-encoding']) {
    res.set('Content-Encoding', 'gzip');
    return res.send(entry.data);
  }
  return res.send(await decompress(entry.data));
}

const publicReplays = replayCache(require('../config/redis').redisClient);
module.exports = { replayCache, publicReplays, sendDocument };
