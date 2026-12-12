const { test } = require('node:test');
const assert = require('node:assert/strict');
const { gunzipSync } = require('node:zlib');
const { replayCache } = require('../src/services/replay-cache');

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
