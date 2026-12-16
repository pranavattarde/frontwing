const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { createClient } = require('redis');
const { GhostRateStore } = require('../src/middleware/ghost-rate-store');

const windowMs = 15 * 60 * 1000;
function store(redis, fallback = { init() {}, increment: assert.fail }) {
  const value = new GhostRateStore(redis, fallback);
  value.init({ windowMs });
  return value;
}

test('a healthy Ghost Battle hit sends only a namespaced digest, in one Redis call, without SQL', async () => {
  const calls = [];
  const limiter = store({
    isReady: true,
    async eval(script, args) {
      calls.push({ script, args });
      return [1, 6000];
    }
  });
  const before = Date.now();
  const hit = await limiter.increment('user_12345');
  assert.equal(hit.totalHits, 1);
  assert.ok(hit.resetTime >= before + 6000 && hit.resetTime <= Date.now() + 6000);
  await limiter.increment('192.0.2.17');
  assert.equal(calls.length, 2);
  assert.equal(calls[0].args.keys[0], limiter.bucket('user_12345'));
  assert.notEqual(calls[0].args.keys[0], calls[1].args.keys[0]);
  for (const { args } of calls) {
    assert.match(args.keys[0], /^budget:ghost:v1:[a-f0-9]{64}$/);
    assert.deepEqual(args.arguments, [String(windowMs), '0']);
  }
  assert.doesNotMatch(JSON.stringify(calls), /user_12345|192\.0\.2\.17/);
});

test('a Redis interruption at the limit hands the count and reset to PostgreSQL and back', async () => {
  let queries = 0;
  const redis = {
    isReady: true,
    async eval() { return [39, 60000]; }
  };
  const limiter = store(redis, {
    init(options) { assert.equal(options.windowMs, windowMs); },
    async increment(key) {
      assert.equal(key, 'user_123');
      return { totalHits: ++queries, resetTime: new Date(Date.now() + windowMs) };
    }
  });
  const first = await limiter.increment('user_123');
  redis.isReady = false;
  assert.deepEqual(await limiter.increment('user_123'), { totalHits: 40, resetTime: first.resetTime });
  redis.isReady = true;
  redis.eval = async () => { throw new Error('connection interrupted'); };
  assert.deepEqual(await limiter.increment('user_123'), { totalHits: 41, resetTime: first.resetTime });
  let args;
  redis.eval = async (_, options) => {
    args = options.arguments;
    return [42, 59000];
  };
  assert.equal((await limiter.increment('user_123')).totalHits, 42);
  assert.equal(args[1], '41');
  assert.ok(Number(args[0]) <= 60000 && Number(args[0]) > 0);
  redis.isReady = false;
  assert.equal((await limiter.increment('user_123')).totalHits, 43);
  assert.equal(queries, 3);
});

test('concurrent PostgreSQL responses arriving out of order preserve the exact limit', async () => {
  let release;
  const redis = { isReady: true, async eval() { return [39, 60000]; } };
  const resetTime = new Date(Date.now() + windowMs);
  const limiter = store(redis, {
    init() {},
    async increment() {
      if (release) return { totalHits: 2, resetTime };
      return new Promise(resolve => { release = () => resolve({ totalHits: 1, resetTime }); });
    }
  });
  await limiter.increment('user');
  redis.isReady = false;
  const first = limiter.increment('user');
  assert.equal((await limiter.increment('user')).totalHits, 41);
  release();
  assert.equal((await first).totalHits, 40);
});

test('an expired handoff cannot extend the fixed window, and both stores failing fails closed', async () => {
  const redis = {
    isReady: true,
    async eval() { return [41, 0]; }
  };
  const limiter = store(redis, {
    init() {},
    async increment() { throw new Error('PostgreSQL unavailable'); }
  });
  await limiter.increment('key');
  let args;
  redis.eval = async (_, options) => {
    args = options.arguments;
    return [1, windowMs];
  };
  assert.equal((await limiter.increment('key')).totalHits, 1);
  assert.deepEqual(args, [String(windowMs), '0']);
  redis.eval = async () => null;
  await assert.rejects(limiter.increment('key'), /PostgreSQL unavailable/);
});

const loopback = /^redis:\/\/(?:localhost|127\.0\.0\.1):6379(?:\/\d+)?$/.test(process.env.REDIS_URL);
test('Redis atomically counts 41 concurrent requests across gateway replicas with one TTL', {
  skip: !loopback || process.env.CI !== 'true'
}, async t => {
  const redis = createClient({ url: process.env.REDIS_URL, socket: { reconnectStrategy: false } });
  await redis.connect();
  const replicas = [store(redis), store(redis)];
  const key = randomUUID();
  const bucket = replicas[0].bucket(key);
  t.after(async () => {
    try { await redis.del(bucket); } finally { await redis.disconnect(); }
  });
  const counts = await Promise.all(Array.from({ length: 41 }, (_, i) => replicas[i % 2].increment(key)));
  assert.deepEqual(counts.map(r => r.totalHits).sort((a, b) => a - b), Array.from({ length: 41 }, (_, i) => i + 1));
  const ttl = await redis.pTTL(bucket);
  assert.ok(ttl > 0 && ttl <= windowMs);
  await replicas[0].decrement(key);
  assert.equal(await redis.get(bucket), '40');
  await replicas[0].increment(key);
  assert.ok(await redis.pTTL(bucket) <= ttl);
});
