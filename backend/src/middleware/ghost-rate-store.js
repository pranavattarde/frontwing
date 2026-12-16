const { createHmac } = require('node:crypto');
const { PostgresRateStore } = require('./postgres-rate-store');

// One atomic operation across all gateway replicas. A recovered key absorbs
// any higher count observed locally during an outage without extending its TTL.
const incrementScript = `
  local hits = redis.call('INCR', KEYS[1])
  local floor = tonumber(ARGV[2])
  if hits <= floor then
    hits = redis.call('INCRBY', KEYS[1], floor + 1 - hits)
  end
  local ttl = redis.call('PTTL', KEYS[1])
  if ttl < 0 then
    ttl = tonumber(ARGV[1])
    redis.call('PEXPIRE', KEYS[1], ttl)
  end
  return {hits, ttl}
`;
const decrementScript = `
  if tonumber(redis.call('GET', KEYS[1]) or '0') > 0 then
    redis.call('DECR', KEYS[1])
  end
  return 1
`;

class GhostRateStore {
  constructor(redis, fallback = new PostgresRateStore('ghostBattle')) {
    this.redis = redis;
    this.fallback = fallback;
    // Bounded, pseudonymous handoff between stores, never an authority on its own.
    this.recent = new Map();
  }
  init(options) {
    this.windowMs = options.windowMs;
    this.fallback.init(options);
  }
  bucket(key) {
    return 'budget:ghost:v1:' + createHmac('sha256', process.env.JWT_SECRET || 'frontwing-local')
      .update('ghostBattle:' + key).digest('hex');
  }
  current(bucket, now) {
    const recent = this.recent.get(bucket);
    if (recent?.resetTime > now) return recent;
    this.recent.delete(bucket);
  }
  async increment(key) {
    const bucket = this.bucket(key);
    const now = Date.now();
    const previous = this.current(bucket, now);
    let result, database;
    if (this.redis.isReady) {
      try {
        const [hits, ttl] = await this.redis.eval(incrementScript, {
          keys: [bucket],
          arguments: [String(previous ? previous.resetTime - now : this.windowMs), String(previous?.totalHits || 0)]
        });
        if (Number.isSafeInteger(hits) && hits > 0 && Number.isSafeInteger(ttl) && ttl >= 0) {
          result = { totalHits: hits, resetTime: new Date(now + ttl) };
        }
      } catch { /* A disconnect between isReady and EVAL also uses PostgreSQL. */ }
    }
    if (!result) {
      database = await this.fallback.increment(key);
      const received = Date.now();
      const last = this.current(bucket, received);
      // Preserve the SQL sequence even if concurrent responses arrive out of
      // order. Add only the Redis hits missing from this PostgreSQL window.
      const counted = last?.database?.resetTime > received ? last.database.totalHits : 0;
      const offset = Math.max(0, (last?.totalHits || 0) - counted);
      result = { totalHits: database.totalHits + offset, resetTime: last?.resetTime ?? database.resetTime };
    }
    const latest = this.current(bucket, Date.now());
    if (!latest || latest.totalHits < result.totalHits) {
      this.recent.delete(bucket);
      if (this.recent.size >= 4096) this.recent.delete(this.recent.keys().next().value);
      this.recent.set(bucket, { ...result, database: database || latest?.database });
    }
    return result;
  }
  async decrement(key) {
    const bucket = this.bucket(key);
    const last = this.current(bucket, Date.now());
    if (last?.totalHits) last.totalHits--;
    if (this.redis.isReady) {
      try { return await this.redis.eval(decrementScript, { keys: [bucket] }); }
      catch { /* Use the fallback during a Redis outage. */ }
    }
    if (last?.database?.totalHits) last.database.totalHits--;
    return this.fallback.decrement(key);
  }
  async resetKey(key) {
    const bucket = this.bucket(key);
    this.recent.delete(bucket);
    if (this.redis.isReady) await this.redis.del(bucket);
    await this.fallback.resetKey(key);
  }
}

module.exports = { GhostRateStore };
