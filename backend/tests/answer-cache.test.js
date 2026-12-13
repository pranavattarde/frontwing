const assert = require('node:assert/strict');
const { test } = require('node:test');
const { CacheService } = require('../src/services/cache.service');
const { redisClient } = require('../src/config/redis');

test('only explicit years and matching session revisions can reuse an answer', async t => {
  const revision = t.mock.method(CacheService, 'revision', async () => 'abc');
  const request = { question:'Who won at Monza?', session_id:'2024_monza', history:[] };
  const key = (owner = 'one') => CacheService.key('engineer', owner, request);
  assert.equal(await key(), null);
  request.question = 'Who won at Monza in 2024?';
  const saved = await key();
  assert.match(saved, /^answer:v5:/);
  assert.notEqual(await key('two'), saved);
  revision.mock.mockImplementation(async () => 'def');
  assert.notEqual(await key(), saved);
  request.history.push({ question:'Something else' });
  assert.equal(await key(), null);
});

test('standings and unavailable answers cannot enter the session cache', async () => {
  const writes = [];
  Object.defineProperties(redisClient, {
    isReady: { value:true, configurable:true },
    setEx: { value:async key => writes.push(key), configurable:true }
  });
  try {
    await CacheService.set('title', { query_type:'standings', status:'success' });
    await CacheService.set('unavailable', { status:'DATA_UNAVAILABLE' });
    await CacheService.set('unclear', { needs_clarification:true });
    await CacheService.set('bad feed', { evidence:{ timing:{ status:'error' } } });
    await CacheService.set('winner', { query_type:'historical_fact', status:'success' });
    assert.deepEqual(writes, ['winner']);
  } finally {
    delete redisClient.isReady;
    delete redisClient.setEx;
  }
});
