import test from "node:test";
import assert from "node:assert/strict";
import { cachedReplay } from "./replayCache.js";
import { encodeReplay, decodeReplay } from "./replayCacheCodec.js";

const session = new Date().getUTCFullYear() + "_british_gp_race";
const pair = ["LEC", "RUS"];
const telemetry = Array.from({ length: 30 }, (_, i) => ({
  t: i / 10,
  x: i,
  y: i / 3,
  z: 2 - i,
  s: 294,
  rpm: 11416,
  g: 7,
  th: 99.5,
  br: false,
  drs: 8,
  d: i * 8,
}));
const lap = {
  status: "success",
  session_id: session,
  drivers: pair.map((code) => ({ code, lap_time_s: 3, telemetry })),
  circuit: { centerline: telemetry.map((p) => [p.x, p.y, p.z]) },
};
function fixture() {
  const entries = new Map();
  return {
    entries,
    async read(key) {
      return entries.get(key);
    },
    async write(key, data, savedAt) {
      entries.set(key, { data, savedAt });
    },
  };
}
const failure = (status) => async () => {
  throw Object.assign(new Error("service"), { status });
};

test("fresh laps retain ordered selection and session, manual refresh bypasses disk", async () => {
  const cache = fixture();
  await cachedReplay(session, pair, async () => lap, {}, cache);
  const hit = await cachedReplay(session, pair, failure(400), {}, cache);
  assert.ok(hit.savedAt);
  assert.equal(hit.stale, undefined);
  await assert.rejects(
    cachedReplay(session, pair.toReversed(), failure(503), {}, cache),
  );
  await assert.rejects(
    cachedReplay("2023_test_race", pair, failure(503), {}, cache),
  );
  await assert.rejects(
    cachedReplay(session, pair, failure(503), { refresh: true }, cache),
  );
  const updated = { ...lap, grand_prix: "Updated" };
  assert.equal(
    await cachedReplay(
      session,
      pair,
      async () => updated,
      { refresh: true },
      cache,
    ),
    updated,
  );
});

test("outages may use recent stale laps, never denied, expired or cancelled reads", async () => {
  const cache = fixture();
  const old = {
    ...lap,
    fetched_at: new Date(Date.now() - 600_000).toISOString(),
  };
  await cachedReplay(session, pair, async () => old, {}, cache);
  const saved = await cachedReplay(session, pair, failure(503), {}, cache);
  assert.equal(saved.stale, true);
  assert.equal(saved.savedAt, Date.parse(old.fetched_at));
  for (const status of [401, 403, 404, 422, 429]) {
    await assert.rejects(
      cachedReplay(session, pair, failure(status), {}, cache),
    );
  }
  const controller = new AbortController();
  await assert.rejects(
    cachedReplay(
      session,
      pair,
      async () => {
        controller.abort();
        return lap;
      },
      { signal: controller.signal },
      cache,
    ),
    { name: "AbortError" },
  );
  cache.entries.values().next().value.savedAt -= 4 * 86400_000;
  await assert.rejects(cachedReplay(session, pair, failure(503), {}, cache));
});

test("incomplete or incorrect returns never populate a selection; storage failures are optional", async () => {
  const cache = fixture();
  for (const patch of [
    { stale: true },
    { pending: true },
    { unavailable_drivers: ["RUS"] },
    { session_id: "invalid" },
    { drivers: [lap.drivers[0]] },
    { drivers: [lap.drivers[0], { ...lap.drivers[1], telemetry: [null] }] },
  ]) {
    await cachedReplay(
      session,
      pair,
      async () => ({ ...lap, ...patch }),
      {},
      cache,
    );
  }
  assert.equal(cache.entries.size, 0);
  assert.equal(
    await cachedReplay(
      session,
      pair,
      async () => lap,
      {},
      { read: failure(503), write: failure(503) },
    ),
    lap,
  );
});

test("cache codec preserves all channel values and drops unrelated fields", async () => {
  const packed = await encodeReplay({
    ...lap,
    account: "private",
    drivers: lap.drivers.map((d) => ({ ...d, token: "secret" })),
  });
  assert.ok(packed.bytes.byteLength < JSON.stringify(lap).length);
  assert.deepEqual(await decodeReplay(packed), lap);
  assert.equal(
    await decodeReplay({ bytes: new ArrayBuffer(1024 * 1024 + 1) }),
    null,
  );
  assert.equal(
    await encodeReplay({ ...lap, name: "a".repeat(6 * 1024 * 1024) }),
    null,
  );
});
