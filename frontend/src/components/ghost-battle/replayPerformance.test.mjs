import test from "node:test";
import assert from "node:assert/strict";
import {
  pixelRatio,
  resolutionGovernor,
  prepareField,
  hydrateField,
} from "./replayPerformance.js";
import { prepareMotion } from "./replayMath.js";
import { prepareKinematics } from "./replayKinematics.js";
import { prepareCircuit } from "./replayCircuit.js";

test("adaptive rendering ignores pauses, steps down under sustained load and takes longer to recover", () => {
  const rate = resolutionGovernor();
  assert.equal(rate(1999), 0);
  for (let i = 0; i < 17; i++) assert.equal(rate(48), 0);
  assert.equal(rate(50), 1);
  for (let i = 0; i < 119; i++) assert.equal(rate(16), 1);
  assert.equal(rate(16), 0);
  assert.ok(
    pixelRatio(1, 1600, 800, 2, true, true) <
      pixelRatio(0, 1600, 800, 2, true, true),
  );
  assert.ok(pixelRatio(3, 2560, 1440, 2, false, true) >= 0.55);
});
test("worker round trip preserves position, road surface, steering and independent driver identity", () => {
  const centerline = Array.from({ length: 101 }, (_, i) => [
    i,
    2,
    3 * Math.sin(i / 10),
  ]);
  const circuit = { centerline, units_per_metre: 0.1, racingLine: true };
  const drivers = ["A", "B", "C", "D", "E"].map((code, n) => ({
    code,
    telemetry: centerline.map(([x, y, z], t) => ({
      x,
      y,
      z: z + n * 0.1,
      t,
      s: 180,
      d: t * 10,
    })),
  }));
  const raw = prepareField({ circuit, drivers });
  const { track, motions } = hydrateField(structuredClone(raw), drivers, false);
  const expected = prepareCircuit(
    circuit,
    drivers.map((d) => ({ points: prepareMotion(d.telemetry) })),
  );
  assert.equal(motions.length, drivers.length);
  assert.equal(track.length, expected.length);
  assert.deepEqual(track.extent, expected.extent);
  for (const m of motions) {
    assert.deepEqual(
      track.nearest(m.points[35]),
      expected.nearest(m.points[35]),
    );
    assert.deepEqual(
      m.kinematics,
      prepareKinematics(m.driver, m.points, track.scale),
    );
    assert.ok(drivers.includes(m.driver));
  }
});
