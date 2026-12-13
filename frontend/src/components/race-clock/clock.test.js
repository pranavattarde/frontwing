import { test } from "node:test";
import assert from "node:assert/strict";
import {
  raceIndex,
  lapAt,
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
test("a crossing fills only subsecond timing drift and leaves source durations intact", () => {
  const laps = [
    {
      driver: "A",
      lap: 1,
      start: 0,
      end: 79.4,
      duration: 79.4,
      sectors: [21, 30, 28.4],
    },
    { driver: "A", lap: 2, start: 80, end: 160 },
    { driver: "A", lap: 3, start: 170, end: null },
  ];
  const result = raceIndex({ ...manifest, laps }, { drivers: [] });
  assert.equal(lapAt(result, "A", 79.9).lap, 1);
  assert.equal(lapAt(result, "A", 80).lap, 2);
  assert.equal(result.crossings[0].duration, 79.4);
  assert.equal(laps[0].end, 79.4);
  assert.equal(lapAt(result, "A", 165), null);
  assert.equal(result.best[2].start, 51);
});
test("stationary feed after retirement is suppressed without hiding an active stop", () => {
  const xy = [
    [101, 10, 20],
    [103, 10, 20],
  ];
  const car = [
    [101, 0],
    [103, 0],
  ];
  const retired = raceIndex(
    {
      ...manifest,
      laps: [
        { driver: "B", lap: 1, start: 0, end: null },
        manifest.laps[0],
        manifest.laps[2],
      ],
    },
    { drivers: [] },
  );
  assert.equal(lapAt(retired, "B", 101), null);
  assert.deepEqual(
    describeSegment(retired, {
      session_id: "race",
      revision: 1,
      start: 90,
      drivers: [
        { code: "B", xy, car },
        { code: "A", xy, car },
      ],
    }).map((row) => row.code),
    ["A"],
  );
});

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
