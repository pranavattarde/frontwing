import { test } from "node:test";
import assert from "node:assert/strict";
import {
  raceIndex,
  timingAt,
  describeSegment,
  chunkIndex,
} from "./raceTime.js";

const manifest = {
  session_id: "race",
  revision: 1,
  duration_s: 180,
  chunk_s: 90,
  centerline: [
    [50, 40, 2],
    [120, 400, 2],
    [30, 800, 1],
  ],
  laps: [
    { driver: "A", lap: 1, start: 0, end: 80 },
    { driver: "B", lap: 1, start: 0, end: 82 },
    { driver: "A", lap: 2, start: 80, end: 170 },
    { driver: "B", lap: 2, start: 82, end: 169 },
  ],
};
const index = raceIndex(manifest, { drivers: [] });

test("race order and timing never use future line crossings", () => {
  assert.equal(timingAt(index, 25)[0].line, undefined);
  assert.deepEqual(
    timingAt(index, 100).map((r) => [r.code, r.gap]),
    [
      ["A", 0],
      ["B", 2],
    ],
  );
  assert.equal(timingAt(index, 169.5)[0].code, "B");
  assert.equal(timingAt(index, 171)[1].gap, 1);
  assert.equal(chunkIndex(manifest, 180), 1);
  assert.equal(chunkIndex(manifest, 89.999), 0);
});
test("common coordinate frame, absolute clock and revision guard", () => {
  const segment = {
    session_id: "race",
    revision: 1,
    drivers: [
      {
        code: "B",
        xy: [
          [91, 50, 40, 2],
          [92, 120, 400, 2],
        ],
        car: [
          [91, 72, 50, 0],
          [92, 72, 60, 0],
        ],
      },
    ],
  };
  const b = describeSegment(index, segment)[0];
  assert.equal(b.telemetry[0].t, 91);
  assert.equal(b.telemetry[1].x, index.circuit.centerline[1][0]);
  assert.equal(b.car_samples.at(-1).d, 20);
  assert.throws(
    () => describeSegment(index, { ...segment, revision: 2 }),
    /revision/,
  );
});
