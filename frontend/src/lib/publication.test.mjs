import test from "node:test";
import assert from "node:assert/strict";
import { watchPublication, staleFeed, traceVersion } from "./publication.js";

function tab(t) {
  const original = {};
  const clock = new Map();
  const install = (key, value) => {
    original[key] = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
  };
  install("window", new EventTarget());
  install("document", Object.assign(new EventTarget(), { hidden: false }));
  install("setTimeout", (run, ms) => {
    const handle = Symbol();
    clock.set(handle, { run, ms });
    return handle;
  });
  install("clearTimeout", (id) => clock.delete(id));
  t.after(() => {
    for (const [key, descriptor] of Object.entries(original)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  return {
    visible(show) {
      document.hidden = !show;
      document.dispatchEvent(new Event("visibilitychange"));
    },
    delay() {
      assert.ok(clock.size <= 1);
      return clock.values().next().value?.ms;
    },
    tick() {
      return clock.values().next().value.run();
    },
  };
}

test("hidden tabs pause polling, then revalidate on resume, reconnect and history restore", async (t) => {
  const page = tab(t);
  page.visible(false);
  let requests = 0;
  const values = [];
  const stop = watchPublication(() => ++requests, x => values.push(x), assert.fail);
  assert.equal(requests, 0);
  page.visible(true);
  window.dispatchEvent(new Event("online"));
  await Promise.resolve();
  assert.equal(page.delay(), 300_000);
  assert.equal(requests, 1, "concurrent events coalesce");
  page.visible(false);
  assert.equal(page.delay(), undefined);
  page.visible(true);
  await Promise.resolve();
  window.dispatchEvent(new Event("online"));
  await Promise.resolve();
  window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
  await Promise.resolve();
  assert.deepEqual(values, [1,2,3,4]);
  stop();
  page.visible(true);
  window.dispatchEvent(new Event("online"));
  assert.equal(requests, 4);
  assert.equal(page.delay(), undefined);
});

test("a failed refresh preserves the previous value and recovers on a bounded retry", async (t) => {
  const page = tab(t);
  let latest;
  const responses = ["round 1", null, null, "round 2"];
  const errors = [];
  const stop = watchPublication(() => responses.shift(), x => latest = x, x => errors.push(x));
  await Promise.resolve();
  await page.tick();
  assert.equal(latest, "round 1");
  assert.equal(page.delay(), 30_000);
  await page.tick();
  assert.equal(page.delay(), 60_000);
  assert.equal(errors.length, 2);
  await page.tick();
  assert.equal(latest, "round 2");
  assert.equal(page.delay(), 300_000);
  stop();
});

test("pending traces use progressive retries without publishing empty data or exhausting two-lap quota", async (t) => {
  const page = tab(t);
  let pending = true, reads = 0, elapsed = 0;
  const results = [];
  const stop = watchPublication(() => {
    reads++;
    return pending ? { pending: true } : { car: [1] };
  }, x => results.push(x), () => {}, false);
  await Promise.resolve();
  while (elapsed + page.delay() < 900_000) {
    elapsed += page.delay();
    await page.tick();
  }
  assert.ok(reads * 2 < 40);
  assert.deepEqual(results, []);
  pending = false;
  await page.tick();
  assert.deepEqual(results, [{ car: [1] }]);
  assert.equal(page.delay(), undefined);
  stop();
});

test("late data is dropped on session changes", async (t) => {
  const page = tab(t);
  let request, finish;
  const stop = watchPublication((signal) => {
    request = signal;
    return new Promise((resolve) => { finish = resolve; });
  }, assert.fail, assert.fail);
  stop();
  assert.equal(request.aborted, true);
  finish({ id: "previous" });
  await Promise.resolve();
  assert.equal(page.delay(), undefined);
});

test("a one-off trace retries on reconnect and stays pinned once loaded", async (t) => {
  const page = tab(t);
  let attempts = 0, value;
  const stop = watchPublication(() => ++attempts === 1 ? null : "trace", x => value = x, () => {}, false);
  await Promise.resolve();
  assert.equal(page.delay(), undefined);
  window.dispatchEvent(new Event("online"));
  await Promise.resolve();
  assert.equal(value, "trace");
  page.visible(false);
  page.visible(true);
  assert.equal(attempts, 2);
  stop();
});

test("a late channel or new race revision invalidates only the matching trace", () => {
  const lap = { car: true, position: false, checked_at: "a" };
  const before = traceVersion(1,lap);
  assert.equal(traceVersion(1, { ...lap, checked_at: "b" }), before);
  assert.notEqual(traceVersion(1, { ...lap, position: true }), before);
  assert.notEqual(traceVersion(1, { ...lap, last_car_success: "b" }), before);
  assert.notEqual(traceVersion(2, lap), before);
});

test("successful HTTP reads can still represent stale saved calendar or news data", () => {
  const sample = { last_updated: "2026-11-04T00:00:00Z" };
  const now = Date.parse(sample.last_updated);
  assert.equal(staleFeed(sample, now), false);
  assert.equal(staleFeed(sample, now + 12 * 3_600_000), true);
  assert.equal(staleFeed({ ...sample, status: "cached_fallback" }, now), true);
  assert.equal(staleFeed({ ...sample, freshness: "stale" }, now), true);
});
