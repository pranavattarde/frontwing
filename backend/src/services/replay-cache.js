const { promisify } = require('node:util');
const compress = promisify(require('node:zlib').gzip);
const decompress = promisify(require('node:zlib').gunzip);

// Only public, validated timing documents use this cache. A short process
// cache remains available when Redis isn't configured. Concurrent misses
// join one read and transient or partial results aren't persisted.
function replayCache(redis, { budget = 12 * 1024 * 1024, now = Date.now } = {}) {
  const local = new Map();
  const pending = new Map();
  let used = 0;
  function forget(key) {
    const entry = local.get(key);
    if (entry) used -= entry.data.length;
    local.delete(key);
  }
  function remember(key, data, seconds) {
    if (data.length > budget) return;
    forget(key);
    while (used + data.length > budget) forget(local.keys().next().value);
    used += data.length;
    local.set(key, { data, expires: now() + seconds * 1000 });
  }
  async function read(key, seconds, fetchData) {
    const hit = local.get(key);
    if (hit && hit.expires > now()) return { status: 200, data: hit.data };
    forget(key);
    if (redis?.isReady) {
      try {
        const saved = await redis.get(key);
        if (saved) {
          const data = Buffer.from(saved, 'base64');
          remember(key, data, Math.min(seconds, 12));
          return { status: 200, data };
        }
      } catch { /* Redis is optional. */ }
    }
    const { status, body } = await fetchData();
    if (status !== 200 || !body || body.pending || body.error) return { status, body };
    const data = await compress(Buffer.from(JSON.stringify(body)), { level: 4 });
    if (!body.incomplete && !body.unavailable_drivers?.length && body.position !== false) {
      remember(key, data, seconds);
      if (redis?.isReady) {
        try { await redis.setEx(key, seconds, data.toString('base64')); }
        catch { /* Still available to this worker. */ }
      }
    }
    return { status, data };
  }
  return (id, ttl, load) => {
    const key = 'race-public:v1:' + id;
    if (!pending.has(key)) pending.set(key, read(key, ttl, load).finally(() => pending.delete(key)));
    return pending.get(key);
  };
}

async function sendDocument(req, res, entry) {
  res.vary('Accept-Encoding');
  if (!entry.data) {
    res.set('Cache-Control', 'no-store');
    if (entry.body?.pending) res.set('Retry-After', '3');
    return res.status(entry.status).json(entry.body);
  }
  res.type('json').set('Cache-Control', 'public, max-age=10, must-revalidate');
  if (req.acceptsEncodings('gzip', 'identity') === 'gzip' && req.headers['accept-encoding']) {
    res.set('Content-Encoding', 'gzip');
    return res.send(entry.data);
  }
  return res.send(await decompress(entry.data));
}

module.exports = { replayCache, sendDocument };
