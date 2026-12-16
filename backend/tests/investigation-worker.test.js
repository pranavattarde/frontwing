const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { setImmediate: settled } = require('node:timers/promises');
const { startWorker } = require('../src/services/investigation-worker');

function fixture(options = {}) {
  const alarms = new Map();
  let claims = 0;
  let scans = 0;
  let clock = 0;
  const worker = startWorker({
    redis: { isReady: false },
    run: async () => { claims++; return false; },
    nextDelay: async () => { scans++; return null; },
    schedule(fn, delay) { alarms.set(++clock, { fn, delay }); return clock; },
    cancel(id) { alarms.delete(id); },
    ...options
  });
  return {
    worker,
    counts: () => [claims, scans, alarms.size],
    async fire(ms) {
      assert.equal(alarms.size, 1);
      const [[id, alarm]] = alarms;
      alarms.delete(id);
      assert.equal(alarm.delay, ms);
      alarm.fn();
      await settled();
    }
  };
}

test('empty queue sleeps indefinitely; concurrent notifications coalesce without Redis', async () => {
  const { worker, counts, fire } = fixture();
  await settled();
  assert.deepEqual(counts(), [0, 1, 0]);
  worker.notify();
  worker.notify();
  await fire(0);
  assert.deepEqual(counts(), [1, 2, 0]);
  worker.stop();
  worker.notify();
  assert.deepEqual(counts(), [1, 2, 0]);
});

test('recover existing leases, preempt long waits for new work, then schedule precise retries', async () => {
  const delays = [120000, 5000, 10000, null];
  const { worker, counts, fire } = fixture({ nextDelay: async () => delays.shift() });
  await settled();
  worker.notify();
  await fire(0);
  await fire(5000);
  await fire(10000);
  assert.deepEqual(counts(), [3, 0, 0]);
  worker.stop();
});

test('notification during the final empty read cannot be lost', async () => {
  let release;
  const { worker, counts, fire } = fixture({
    nextDelay: async () => new Promise(resolve => { release = resolve; })
  });
  worker.notify();
  release(null);
  await settled();
  await fire(0);
  release(null);
  await settled();
  assert.deepEqual(counts(), [1, 0, 0]);
  worker.stop();
});

test('Redis messages wake peers, ignore self, and publish failure does not block local jobs', async () => {
  let wake, channel, disconnected;
  const redis = {
    isReady: true,
    duplicate: () => ({
      isOpen: true,
      on() {},
      async connect() {},
      async subscribe(topic, callback) { channel = topic; wake = callback; },
      async disconnect() { disconnected = true; }
    }),
    async publish(topic, origin) {
      assert.equal(topic, channel);
      wake(origin);
      throw new Error('unavailable');
    }
  };
  const { worker, counts, fire } = fixture({ redis });
  await settled();
  wake('another worker');
  await fire(0);
  worker.notify();
  await fire(0);
  assert.deepEqual(counts(), [2, 3, 0]);
  worker.stop();
  assert.equal(disconnected, true);
});

test('startup offline hooks the first Redis recovery once without polling SQL', async () => {
  const redis = new EventEmitter();
  let subscriptions = 0;
  redis.duplicate = () => ({
    on() {},
    async connect() {},
    async subscribe() { subscriptions++; }
  });
  const { worker, counts } = fixture({ redis });
  await settled();
  assert.equal(subscriptions, 0);
  redis.emit('ready');
  redis.emit('ready');
  await settled();
  assert.equal(subscriptions, 1);
  assert.deepEqual(counts(), [0, 1, 0]);
  worker.stop();
});
