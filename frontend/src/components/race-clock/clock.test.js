import { test } from "node:test";
import assert from "node:assert/strict";
import { lapCompound, replayEntry } from "./replayEntry.js";
import {
  approachingBoundary,
  canLookAhead,
  readDocument,
  verifyWindow,
} from "./recording.js";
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
test("prefetch follows playback time and skips background or metered sessions", () => {
  assert.equal(canLookAhead(undefined, false, true), true);
  assert.equal(canLookAhead({ saveData: true }, false, true), false);
  assert.equal(canLookAhead({ effectiveType: "slow-2g" }, false, true), false);
  assert.equal(canLookAhead({}, true, true), false);
  assert.equal(canLookAhead({}, false, false), false);
  assert.equal(approachingBoundary(manifest, 0, 75, 1), false);
  assert.equal(approachingBoundary(manifest, 0, 78, 1), true);
  assert.equal(approachingBoundary(manifest, 0, 78, 0.25), false);
  assert.equal(approachingBoundary(manifest, 0, 12, 16), true);
  assert.equal(approachingBoundary(manifest, 1, 175, 16), false);
});
test("a race window must match its revision, session and exact clock boundaries", () => {
  const data = {
    session_id: "race",
    revision: 1,
    index: 1,
    start: 90,
    end: 180,
    drivers: [],
  };
  verifyWindow(manifest, 1, data);
  verifyWindow({ ...manifest, duration_s: 171 }, 1, { ...data, end: 171 });
  assert.throws(() => verifyWindow(manifest, 1, { ...data, revision: 2 }), {
    revised: true,
  });
  for (const mismatch of [
    { index: 0 },
    { session_id: "other" },
    { start: 91 },
    { end: 179 },
    { drivers: null },
  ])
    assert.throws(
      () => verifyWindow(manifest, 1, { ...data, ...mismatch }),
      /race clock/,
    );
});
test("network and cold archive retries are bounded, abortable and respect rate limits", async (t) => {
  const controller = new AbortController();
  const queue = [
    null,
    Response.json({ pending: true }, { status: 202 }),
    Response.json({ pending: true }, { status: 202 }),
    Response.json(manifest),
  ];
  const fetch = t.mock.method(globalThis, "fetch", async () => {
    const next = queue.shift();
    if (!next) throw Error("network down");
    return next;
  });
  const waits = [];
  const read = () =>
    readDocument("/test", "race", controller.signal, (_, ms) => waits.push(ms));
  assert.deepEqual(await read(), manifest);
  assert.deepEqual(waits, [1500, 3000, 6000]);
  queue.push(Response.json({}, { status: 429 }));
  await assert.rejects(read(), /busy/);
  assert.equal(fetch.mock.callCount(), 5);
  await assert.rejects(read(), /did not respond/);
  assert.equal(fetch.mock.callCount(), 8);
  for (let i = 0; i < 10; i++)
    queue.push(Response.json({ pending: true }, { status: 202 }));
  await assert.rejects(read(), /taking longer/);
  assert.equal(fetch.mock.callCount(), 18);
  controller.abort();
  await assert.rejects(read(), { name: "AbortError" });
  assert.equal(fetch.mock.callCount(), 18);
});
test("replay identity prioritises the recorded session, never the lap or grid number", () => {
  const roster = {
    number: "33",
    team_name: "Red Bull Racing",
    team_color: "#3671C6",
  };
  assert.deepEqual(replayEntry("VER", { driver_number: "1" }, roster), {
    driver_code: "VER",
    number: 1,
    team_name: "Red Bull Racing",
    team_color: "#3671C6",
  });
  assert.equal(replayEntry("VER", { number: 0 }, roster).number, 33);
  assert.equal(
    replayEntry("VER", { grid_position: 2, lap_number: 11 }).number,
    null,
  );
  const stints = [{ first: 1, last: 20, compound: "hard" }];
  assert.equal(lapCompound("soft", 20, stints), "SOFT");
  assert.equal(lapCompound("UNKNOWN", 20, stints), "HARD");
  assert.equal(lapCompound(null, 21, stints), null);
});

test("tyres change on each car's own lap clock and rewind with the replay", () => {
  const race = raceIndex(
    {
      ...manifest,
      laps: manifest.laps.map((lap) => ({
        ...lap,
        number: lap.driver === "A" ? 44 : 16,
        compound: lap.lap === 1 ? "MEDIUM" : null,
      })),
    },
    {
      drivers: ["A", "B"].map((code) => ({
        code,
        team: "Ferrari",
        stints: [{ first: 2, last: 2, compound: "SOFT" }],
      })),
    },
    [{ code: "A", team_color: "#E80020" }],
  );
  const [a, b] = describeSegment(race, {
    session_id: "race",
    revision: 1,
    drivers: ["A", "B"].map((code) => ({
      code,
      xy: [
        [79, 50, 40, 2],
        [81, 120, 400, 2],
      ],
    })),
  });
  assert.equal(a.number, 44);
  assert.equal(a.team_color, "#E80020");
  assert.equal(b.team_name, "Ferrari");
  assert.equal(a.compoundAt(80), "SOFT");
  assert.equal(b.compoundAt(80), "MEDIUM");
  assert.equal(a.compoundAt(79), "MEDIUM");
  assert.equal(b.compoundAt(175), null);
});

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
