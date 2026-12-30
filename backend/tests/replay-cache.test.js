const { test } = require('node:test');
const assert = require('node:assert/strict');
const { gunzipSync } = require('node:zlib');
const { replayCache, publicReplays } = require('../src/services/replay-cache');
const { GhostBattleService: ghost } = require('../src/services/ghost_battle.service');
const { pool } = require('../src/config/db');
const { GhostBattleController } = require('../src/controllers/ghost_battle.controller');

test('a hosted catalogue outage never attempts to launch local Python or expose internal errors', async t => {
  const oldEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  t.after(() => { if (oldEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = oldEnv; });
  t.mock.method(pool, 'query', async () => ({ rows: [{ signing_key: 'fixture' }] }));
  t.mock.method(globalThis, 'fetch', async () => ({ ok: false, status: 502 }));
  const local = t.mock.method(ghost, 'getPythonEnvironment', assert.fail);
  const res = { status(code) { this.code = code; return this; }, json(body) { this.body = body; } };
  t.mock.method(console, 'error', () => {});
  await GhostBattleController.getDriversTeams({ query: { session_id: '2025_outage_gp_race' } }, res);
  assert.equal(local.mock.callCount(), 0);
  assert.equal(res.code, 503);
  assert.equal(res.body.message, 'The timing catalogue is temporarily unavailable.');
  t.mock.method(ghost, 'getAvailableGPs', async () => { throw new Error('internal connection details'); });
  await GhostBattleController.getAvailableGPs({ query: { year: '2026' } }, res);
  assert.equal(res.code, 503);
  assert.doesNotMatch(res.body.message, /internal connection/);
});

function fakeRedis() {
  const db = new Map();
  return {
    isReady: true,
    get: async key => db.get(key) || null,
    mGet: async keys => keys.map(key => db.get(key)),
    setEx: async (key, _ttl, value) => db.set(key, value)
  };
}

test('a Ghost Battle POST streams the cached gzip bytes without a shared HTTP cache', async t => {
  const session = '2026_compressed_gp_race';
  const body = replay(session, 1);
  t.mock.method(pool, 'query', async () => ({ rows: [{ payload: body }] }));
  for (const encoding of ['gzip', 'identity']) {
    const req = { body: { session_id: session, driver_ids: ['AAA','BBB'] },
      headers: { 'accept-encoding': encoding }, acceptsEncodings: () => encoding };
    const headers = {};
    const res = {
      vary(key) { headers.Vary = key; },
      set(k, v) { headers[k] = v; return this; },
      type() { return this; },
      send(bytes) { return bytes; }
    };
    const data = await GhostBattleController.getGhostBattleData(req, res);
    assert.equal(headers['Cache-Control'], 'no-store');
    assert.equal(headers.Vary, 'Accept-Encoding');
    assert.equal(headers['Content-Encoding'], encoding === 'gzip' ? 'gzip' : undefined);
    assert.deepEqual(JSON.parse(encoding === 'gzip' ? gunzipSync(data) : data), body);
  }
});

function replay(session_id, revision, codes = ['AAA', 'BBB']) {
  return { session_id, revision, drivers: codes.map(code => ({ code, telemetry: Array(10).fill({ speed: 270 }) })) };
}

test('public replay joins misses and expires, including without Redis', async () => {
  let time = 0, count = 0;
  const read = replayCache({ isReady: true, get: async () => { throw Error('offline'); } }, { now: () => time });
  const load = async () => ({ status: 200, body: { revision: ++count } });
  const results = await Promise.all(Array.from({length: 10}, () => read('test:1', 3, load)));
  assert.equal(count, 1);
  assert.equal(JSON.parse(gunzipSync(results[1].data)).revision, 1);
  await read('test:1', 3, load);
  assert.equal(count, 1);
  time += 3100;
  await read('test:1', 3, load);
  await read('test:2', 3, load);
  assert.equal(count, 3);
});

test('never persist pending, partial or failed documents', async () => {
  const read = replayCache(null);
  for (const response of [{ status: 202, body: { pending: true } },
    { status: 200, body: { unavailable_drivers: ['AAA'] } }, { status: 503, body: { error: 'busy' } }]) {
    let count = 0;
    for (let i = 0; i < 2; i++) await read('test', 180, () => { count++; return response; });
    assert.equal(count, 2);
  }
});

test('shared cache honors publication and manual invalidations across gateways', async () => {
  const redis = fakeRedis();
  const a = replayCache(redis), b = replayCache(redis);
  let revision = 0;
  const read = client => client.json('roster', 300, async () => ({ revision: ++revision }), { session: 'race' });
  assert.equal((await read(a)).revision, 1);
  assert.equal((await read(b)).revision, 1);
  await b.invalidate('race');
  assert.equal((await read(a)).revision, 2);
  assert.equal((await read(b)).revision, 2);
  await redis.setEx('revision:race', 300, '5');
  assert.equal((await read(b)).revision, 3);
  redis.isReady = false;
  await b.invalidate('race');
  assert.equal((await read(b)).revision, 4);
  redis.isReady = true;
  assert.ok((await read(b)).revision >= 4);
  assert.equal((await read(a)).revision, revision);
});

test('slow reads cannot resurrect a corrected replay', async () => {
  const cache = replayCache(null);
  const options = { session: 'race' };
  let done, signal;
  const started = new Promise(resolve => { signal = resolve; });
  const inFlight = cache.json('battle', 60, () => new Promise(resolve => {
    done = resolve;
    signal();
  }), options);
  await started;
  await cache.invalidate(options.session);
  await cache.put('battle', 60, { revision: 2 }, options);
  done({ revision: 1 });
  await inFlight;
  assert.equal((await cache.json('battle', 60, assert.fail, options)).revision, 2);
});

test('stale fallback is explicit, time-limited and restricted to transient failures', async () => {
  let time = 0;
  const redis = fakeRedis();
  const cache = replayCache(redis, { now: () => time });
  const options = { session: 'race', staleFor: 10 };
  const offline = () => { throw Error('offline'); };
  await cache.json('roster', 5, () => ({ revision: 1 }), options);
  await cache.json('battle', 5, () => ({ revision: 1 }), options);
  time = 4000;
  const other = replayCache(redis, { now: () => time });
  assert.deepEqual(await other.json('roster', 5, offline, options), { revision: 1 });
  time = 6000;
  redis.isReady = false;
  assert.deepEqual(await other.json('roster', 5, offline, options), { revision: 1, stale: true, freshness: 'stale' });
  assert.equal((await other('roster', 5, () => ({ status: 503 }), options)).stale, true);
  await assert.rejects(other.json('roster', 5, () => {
    throw Object.assign(Error('invalid'), { status: 422 });
  }, options), /invalid/);
  assert.equal((await other('roster', 5, () => ({ status: 404 }), options)).status, 404);
  await assert.rejects(other.json('roster', 5, offline, options), /offline/);
  assert.equal((await cache.json('battle', 5, offline, options)).stale, true);
  time = 15001;
  await assert.rejects(cache.json('battle', 5, offline, options), /offline/);
});

test('published comparisons hit Postgres once across equivalent requests and refresh writes through', async t => {
  const session = '2025_published_race';
  let reads = 0;
  t.mock.method(pool, 'query', async (sql, args) => {
    if (sql.includes('FROM hero_content')) return { rows: [{ session_id: session,
      classification: { podium: [{ code: 'BBB' }, { code: 'AAA' }] } }] };
    if (sql.includes('INSERT INTO published_race_replays')) return { rows: [{ checked_at: 'new' }] };
    assert.match(sql, /SELECT payload, checked_at FROM published_race_replays/);
    assert.match(sql, /s.updated_at > r.checked_at/);
    assert.deepEqual(args, [session, ['AAA', 'BBB']]);
    reads++;
    return { rows: [{ payload: replay(session, 1), checked_at: 'old' }] };
  });
  t.mock.method(ghost, 'runPython', async () => replay(session, 2));
  const get = () => ghost.getGhostBattleData(session, [' bbb ', 'aaa']);
  const results = await Promise.all(Array.from({ length: 10 }, get));
  assert.equal(results[0].published_at, 'old');
  assert.equal((await ghost.getGhostBattleData(session, ['AAA', 'BBB'])).revision, 1);
  assert.equal(reads, 1);
  await ghost.publishLatestReplay();
  assert.equal((await get()).published_at, 'new');
  assert.equal((await get()).revision, 2);
  assert.equal(reads, 1);
});

test('roster and custom telemetry share refresh boundaries but never cache missing drivers', async t => {
  const session = '2024_custom_race';
  const db = t.mock.method(pool, 'query', async () => ({ rows: [] }));
  let roster = 0, generated = 0;
  t.mock.method(ghost, 'runPython', async (action, args) => {
    if (action === 'drivers_teams') return { session_id: session, teams: [{}], drivers: [{}], revision: ++roster };
    ++generated;
    return replay(session, generated, args[1] === 'AAA,BBB' ? ['AAA', 'BBB'] : ['AAA']);
  });
  const read = () => Promise.all([ghost.getDriversAndTeams(session), ghost.getGhostBattleData(session, ['AAA', 'BBB'])]);
  await read();
  assert.deepEqual((await read()).map(d => d.revision), [1, 1]);
  assert.equal(db.mock.callCount(), 1);
  await ghost.invalidateSession(session);
  assert.deepEqual((await read()).map(d => d.revision), [2, 2]);
  for (let i = 0; i < 2; i++) await ghost.getGhostBattleData(session, ['AAA', 'CCC']);
  assert.equal(db.mock.callCount(), 4);
  assert.equal(generated, 4);
});

test('catalogue polls share a half-hour window, even before the first classification', async t => {
  const year = new Date().getUTCFullYear();
  const session = year + '_opener_race';
  let time = 0, classified = false;
  const clock = replayCache(null, { now: () => time });
  t.mock.method(publicReplays, 'json', clock.json);
  t.mock.method(publicReplays, 'invalidate', clock.invalidate);
  const upstream = t.mock.method(ghost, 'runPython', async action => {
    if (action === 'available_years') return { years: classified ? [year, year-1] : [year-1] };
    if (action === 'available_gps') return { year, gps: classified ? [{ session_id: session }] : [] };
    return { session_id: session, teams: [{}], drivers: [{}] };
  });
  for (let i = 0; i < 6; i++) {
    assert.deepEqual((await ghost.getAvailableYears()).years, [year-1]);
    assert.deepEqual((await ghost.getAvailableGPs(year)).gps, []);
    time += 300000;
  }
  assert.equal(upstream.mock.callCount(), 2);
  time -= 1;
  classified = true;
  await ghost.invalidateSession(session);
  assert.equal((await ghost.getAvailableYears()).years[0], year);
  assert.equal((await ghost.getAvailableGPs(year)).gps[0].session_id, session);
  await ghost.getDriversAndTeams(session);
  time += 300000;
  await ghost.getDriversAndTeams(session);
  assert.equal(upstream.mock.callCount(), 5);
  time += 1500000;
  await ghost.getDriversAndTeams(session);
  assert.equal(upstream.mock.callCount(), 6);
});

test('lap revisions, publication, and maintenance replies invalidate only the relevant timing', async t => {
  const session = '2024_route_race';
  let reads = 0, reply;
  t.mock.method(require('../src/services/ai-client'), 'fetchAI', async (_url, options) => ({
    ok: true, status: 200, json: async () => options.method === 'POST' ? reply :
      { car: [0, 1], xy: [0, 1], revision: ++reads }
  }));
  const clear = t.mock.method(require('../src/services/publications'), 'invalidatePublic', async () => {});
  const router = require('../src/routes/race-evidence.routes');
  // Exercise the handlers after authorization without network or credentials.
  const request = async (method, path, v) => {
    const route = router.stack.find(layer => layer.route?.path === path).route;
    const req = { method, params: { id: session, driver: 'AAA', lap: '5', offset: '0' },
      headers: {}, query: { v }, acceptsEncodings: () => 'identity' };
    const res = { vary() {}, type() { return this; }, set() { return this; },
      send: bytes => JSON.parse(bytes), json: value => value };
    return route.stack.at(-1).handle(req, res, error => { throw error; });
  };
  const read = async v => (await request('GET', '/:id/laps/:driver/:lap', v)).revision;
  assert.equal(await read('v1'), 1);
  assert.equal(await read('v1'), 1);
  assert.equal(await read('v2'), 2);
  reply = { session_id: session, status: 'current' };
  await request('POST', '/reconcile/:offset');
  reply.status = 'checked';
  await request('POST', '/maintenance/warm-laps');
  assert.equal(clear.mock.callCount(), 0);
  assert.equal(await read('v2'), 2);
  await request('POST', '/:id/evidence/refresh');
  assert.equal(await read('v2'), 3);
  reply = { rounds: [{ session_id: session, status: 'published' }, { status: 'deferred' }] };
  await request('POST', '/maintenance/archive-batch/:year/:round');
  assert.equal(await read('v2'), 4);
  assert.equal(clear.mock.callCount(), 2);
  const catalog = async () => (await request('GET', '/:id/evidence')).revision;
  assert.equal(await catalog(), 5);
  assert.equal(await catalog(), 5);
  reply = { updated_sessions: [session] };
  await request('POST', '/maintenance/warm-laps');
  assert.equal(await catalog(), 6);
  assert.equal(await read('v2'), 4);
});
