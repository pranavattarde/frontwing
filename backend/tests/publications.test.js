const test = require('node:test');
const assert = require('node:assert/strict');
const { publicStore } = require('../src/services/publications');
const { pool } = require('../src/config/db');
const { storageGate } = require('../src/services/migration.service');

test('a suspended database retries on demand without skipping migrations or starting duplicate workers', async () => {
  let calls = 0, clock = 0, workers = 0;
  const gate = storageGate(async () => {
    if (++calls === 1) throw Object.assign(new Error('offline'), { code: 'ECONNREFUSED' });
  }, () => { workers++; }, () => clock);
  assert.equal(await gate(), false);
  assert.equal(await gate(), false);
  assert.deepEqual([calls, workers], [1, 0]);
  clock += 31000;
  assert.deepEqual(await Promise.all([gate(), gate(), gate()]), [true, true, true]);
  assert.deepEqual([calls, workers], [2, 1]);
  const broken = storageGate(async () => { throw new Error('invalid migration'); }, assert.fail);
  await assert.rejects(broken(), /invalid migration/);
});

function sharedRedis() {
  const entries = new Map();
  return {
    isReady: true,
    get: async key => entries.get(key) || null,
    set: async (key, value) => entries.set(key, value),
  };
}

test('health and live never touch the database, readiness detects an outage', async t => {
  const check = t.mock.method(pool, 'query', async () => { throw new Error('offline'); });
  const { app } = require('../src/index');
  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await new Promise(resolve => server.once('listening', resolve));
  const url = 'http://127.0.0.1:' + server.address().port;
  for (const path of ['/live','/health','/health']) {
    const response = await fetch(url + path);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).live, true);
  }
  assert.equal(check.mock.callCount(), 0);
  assert.equal((await fetch(url + '/ready')).status, 503);
  assert.equal(check.mock.callCount(), 1);
});

test('concurrent and repeat visitors share data until a publisher invalidates it', async () => {
  const redis = sharedRedis();
  let reads = 0;
  const a = publicStore(redis), b = publicStore(redis);
  const load = async () => ({ revision: ++reads });
  await Promise.all(Array.from({length: 10}, () => a.readPublic('latest', load)));
  assert.equal((await b.readPublic('latest', load)).revision, 1);
  await a.invalidatePublic();
  assert.equal((await b.readPublic('latest', load)).revision, 2);
  assert.equal((await a.readPublic('latest', load)).revision, 2);
});

test('publication fences an older response and recovers from unavailable Redis', async () => {
  const redis = sharedRedis();
  const cache = publicStore(redis);
  let finish;
  const first = cache.readPublic('feature', () => new Promise(resolve => { finish = resolve; }));
  await new Promise(resolve => setImmediate(resolve));
  redis.isReady = false;
  await cache.invalidatePublic();
  finish({ revision: 1 });
  await first;
  const next = await cache.readPublic('feature', async () => ({ revision: 2 }));
  assert.equal(next.revision, 2);
  redis.isReady = true;
  assert.equal((await cache.readPublic('feature', assert.fail)).revision, 2);
});

test('only a failed read can serve an explicitly stale copy, with a bounded lifetime', async () => {
  let now = 0;
  const redis = sharedRedis();
  const cache = publicStore(redis, () => now);
  const fail = async () => { throw new Error('offline'); };
  await cache.readPublic('id', async () => ({ id: 'a' }));
  now += 1900000;
  assert.equal((await publicStore(redis, () => now).readPublic('id', fail)).stale, true);
  assert.equal(await cache.readPublic('id', async () => null), null);
  await assert.rejects(cache.readPublic('other', fail), /offline/);
  now += 31 * 86400000;
  await assert.rejects(cache.readPublic('id', fail), /offline/);
});

test('a withdrawn result is not resurrected during a later outage or cached as permanently missing', async () => {
  let now = 0;
  const redis = sharedRedis();
  const a = publicStore(redis, () => now), b = publicStore(redis, () => now);
  const first = { revision: 1 };
  await a.readPublic('briefing', async () => first);
  await b.readPublic('briefing', assert.fail);
  now += 1900000;
  await assert.rejects(a.readPublic('briefing', async () => {
    throw Object.assign(new Error('request rejected'), { status: 422 });
  }), /request rejected/);
  assert.equal(await a.readPublic('briefing', async () => null), null);
  for (const client of [a, b]) {
    await assert.rejects(client.readPublic('briefing', async () => { throw new Error('offline'); }), /offline/);
  }
  assert.equal((await b.readPublic('briefing', async () => ({ revision: 2 }))).revision, 2);
  assert.equal((await a.readPublic('briefing', assert.fail)).revision, 2);
});
