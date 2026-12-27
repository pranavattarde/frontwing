import assert from "node:assert/strict";
import { test } from "node:test";
import { activeAt, carSeparation, directedDriver } from "./replayDirection.js";
import { analyse, exportTelemetry } from "./traceMetrics.js";
import { prepareMotion, sampleAtTime } from "./replayMath.js";

function lap(code, ratio = 1) {
  return {
    code,
    telemetry: Array.from({ length: 21 }, (_, i) => ({
      d: i * 25,
      t: i * 0.5 * ratio,
      s: i >= 5 && i < 8 ? 160 : 225,
      br: i >= 4 && i < 7 ? 1 : 0,
      th: i >= 4 && i < 7 ? 0 : 100,
      g: 6,
    })),
  };
}

test("Distance comparison samples separate clocks, computes braking windows and seeks from the followed reference", () => {
  const x = analyse(lap("A"), lap("B", 1.1));
  assert.ok(Math.abs(x.read(200)[0].delta + 0.4) < 1e-9);
  assert.equal(x.seek(200), 4);
  assert.equal(x.toPosition(4), 200);
  assert.equal(x.zones.length, 1);
  assert.equal(x.zones[0].brakeDistance, 75);
  assert.ok(x.zones[0].delta < 0);
  assert.equal(x.zones[0].first.min, 160);
  const m = analyse({ ...lap("A"), timeAtDistance: true }, lap("B", 1.1));
  assert.equal(m.seek(200), 200);
  assert.equal(m.toPosition(200), 200);
  assert.equal(
    m.charts.some((c) => c.key === "rpm"),
    false,
  );
});

test("Absolute time race windows are not resynchronised to lap starts", () => {
  const a = { ...lap("A"), segment: true };
  const b = { ...lap("B", 1.1), segment: true };
  for (const p of a.telemetry) p.t += 90;
  for (const p of b.telemetry) p.t += 91;
  const x = analyse(a, b);
  assert.deepEqual([x.timed, x.lo, x.hi], [true, 91, 100]);
  assert.equal(x.toPosition(95), 95);
  assert.deepEqual(
    x.read(95).map((p) => p.t),
    [95, 95],
  );
  assert.equal(
    x.charts.some((c) => c.key === "delta"),
    false,
  );
  assert.deepEqual(x.zones, []);
});

test("Independent outages suppress samples, long-gap ghosts and implausible positions", () => {
  const points = [
    { t: 0, s: 20 },
    { t: 1, s: 50 },
    { t: 5, s: 100 },
  ];
  assert.equal(sampleAtTime(points, 2).s, null);
  assert.equal(sampleAtTime(points, 5).s, 100);
  assert.equal(sampleAtTime(points, 5).accel, null);
  const motion = {
    points,
    driver: { segment: true, quality: { gaps: [[0.2, 0.6]] } },
  };
  assert.equal(activeAt(motion, -0.7), true);
  assert.equal(activeAt(motion, 0.3), false);
  assert.equal(activeAt(motion, 1), true);
  assert.equal(activeAt(motion, 2), false);
  assert.equal(activeAt(motion, 5.76), false);
});

test("Close-up visibility follows the car footprint at any circuit scale", () => {
  const target = { x: 0, y: 0, z: 0, yaw: 0 };
  const rival = { x: 0, y: 0, z: 3 };
  assert.ok(carSeparation(rival, target, 1) < 1);
  assert.ok(carSeparation({ ...rival, z: 6 }, target, 1) > 1);
  assert.ok(carSeparation({ ...rival, y: 4 }, target, 1) > 1);
  assert.ok(carSeparation(rival, { ...target, yaw: Math.PI / 2 }, 1) > 1);
  assert.equal(carSeparation({ ...rival, z: 30 }, target, 10), carSeparation(rival, target, 1));
});

test("Director picks a close trailing car but avoids opposing traffic", () => {
  const car = (code, x, speed = 50) => ({
    driver: { code, segment: true },
    points: prepareMotion(
      [0, 1].map((t) => ({ t, x: x + speed * t, y: 0, z: 0, s: 180 })),
    ),
  });
  const race = [car("A", 0), car("B", 15), car("C", 160), car("D", 210, -50)];
  assert.equal(directedDriver(race, 0.5, 1, "C"), "A");
  race[0].driver.quality = { gaps: [[0, 1]] };
  assert.equal(directedDriver(race, 0.5, 1, "C"), "C");
});

test("CSV exports retain measured frequencies and escape spreadsheet formulae", () => {
  const a = lap("A");
  const b = {
    ...lap("B"),
    source: "=1+2",
    car_samples: [{ t: 0, s: 212, rpm: 12003 }],
  };
  const csv = exportTelemetry([a, b], "test", "csv");
  assert.equal(csv.split("\r\n").length, 44);
  assert.ok(csv.includes("'=1+2"));
  const { traces } = JSON.parse(exportTelemetry([a, b], "test", "json"));
  assert.equal(traces[1].car[0].rpm, 12003);
  assert.equal(traces[1].positions.length, 21);
});
