import test from "node:test";
import assert from "node:assert/strict";
import { cornerAt, cornerDNA } from "./cornerDNA.js";

function lap(code, shift = 0, ratio = 1) {
  const telemetry = Array.from({ length: 51 }, (_, i) => {
    const local = i - shift;
    const phase = local % 25;
    const s =
      phase < 5
        ? 235
        : phase < 10
          ? 235 - 25 * (phase - 5)
          : Math.min(235, 110 + 13 * (phase - 10));
    const br = phase >= 5 && phase < 10;
    const th = phase < 5 || phase >= 14 ? 100 : br ? 0 : 68;
    return { t: i * 0.2 * ratio, d: 10 * i, br, th, s };
  });
  return { code, telemetry };
}

function close(a, b) {
  assert.ok(Math.abs(a - b) < 1e-8, a + " vs " + b);
}

test("paired comparisons use interpolated speed at identical entry and exit distances", () => {
  const a = lap("LEC"),
    b = lap("NOR", 1, 1.1);
  const zones = cornerDNA(a, b);
  assert.equal(zones.length, 2);
  const z = zones[0];
  assert.deepEqual([z.from, z.to], [15, 205]);
  assert.deepEqual([z.first.brake, z.second.brake], [50, 60]);
  assert.deepEqual([z.first.throttle, z.second.throttle], [140, 150]);
  assert.deepEqual([z.first.entry, z.first.min, z.first.exit], [235, 110, 235]);
  // 205 m is halfway between 227 and 235 km/h.
  close(z.second.exit, (227 + 235) / 2);
  close(z.first.duration, 3.8);
  close(z.delta, -0.38);
  const swap = cornerDNA(b, a)[0];
  assert.equal(z.id, swap.id);
  close(z.delta, -swap.delta);
  assert.ok(z.to <= zones[1].from);
  assert.equal(cornerAt(zones, zones[1].start), zones[1]);
  assert.equal(cornerAt(zones, 0), z);
});

test("race lap offsets affect jump and loop times but never time gained", () => {
  const a = lap("LEC"),
    b = lap("NOR", 0);
  a.start_offset_s = 17;
  b.start_offset_s = 42;
  const [z] = cornerDNA(a, b);
  close(z.start, 17.3);
  close(z.end, 21);
  close(z.delta, 0);
});

test("same-driver laps use distinct replay labels, measured car channels and distance clocks", () => {
  const a = lap("LEC L7"),
    b = lap("LEC L14", 1);
  for (const driver of [a, b]) {
    driver.driver_code = "LEC";
    driver.car_samples = driver.telemetry;
    driver.telemetry = [];
    driver.timeAtDistance = (d) => d * 0.02;
  }
  const [z] = cornerDNA(a, b);
  assert.equal(z.start, z.from);
  assert.equal(z.end, z.to);
  assert.deepEqual(cornerDNA(a, a), []);
});

test("no matched corners without observed braking, shared distances or valid clocks", () => {
  const a = lap("HAM"),
    b = lap("RUS");
  assert.deepEqual(cornerDNA({ ...a, segment: true }, b), []);
  assert.deepEqual(cornerDNA(a, lap("RUS", 10)), []);
  for (const key of ["d", "s", "br", "t"]) {
    const broken = lap("RUS");
    for (const p of broken.telemetry) p[key] = null;
    assert.deepEqual(cornerDNA(a, broken), []);
  }
  b.telemetry[14].d = 0;
  assert.deepEqual(cornerDNA(a, b), []);
});

test("data loss only suppresses the affected evidence", () => {
  const a = lap("VER"),
    b = lap("ALO");
  b.telemetry[14].th = null;
  assert.equal(cornerDNA(a, b)[0].second.throttle, null);
  b.telemetry[4].br = null;
  assert.equal(cornerDNA(a, b).length, 1);
  b.telemetry[4].br = false;
  b.telemetry.slice(8).forEach((p) => (p.t += 4));
  const zones = cornerDNA(a, b);
  assert.equal(zones.length, 1);
  assert.equal(zones[0].first.brake, 300);
});
