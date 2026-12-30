import test from "node:test";
import assert from "node:assert/strict";
import { getDirectorCues, directReplay } from "./director.js";

const lap = (code, name, ratio = 1, start = 0) => ({
  code,
  name,
  start_offset_s: start,
  lap_number: 7,
  lap_time_s: 10 * ratio,
  sector_1: 3 * ratio + "s",
  sector_2: 3 * ratio + "s",
  sector_3: 4 * ratio + "s",
  telemetry: Array.from({ length: 51 }, (_, i) => ({
    t: i * 0.2 * ratio,
    d: i * 10,
    s: i === 4 ? 292 : i % 25 >= 8 && i % 25 < 12 ? 123 : 238,
    br: i % 25 >= 5 && i % 25 < 11,
  })),
});
const a = lap("VER", "Max Verstappen", 1, 2);
const b = lap("ANT", "Kimi Antonelli", 1.1, 1);
const cues = getDirectorCues({ drivers: [a, b] }, "VER", "ANT");
const direct = (q, t) => directReplay(q, cues, t);

test("session names, full names and codes jump to measured samples with race offsets", () => {
  assert.equal(direct("show Kimi's top speed").code, "ANT");
  assert.equal(direct("maximum speed").time, 2.8);
  assert.equal(direct("When did Max Verstappen start braking?").time, 3);
  assert.equal(direct("Show VER's next braking point", 3).time, 8);
  assert.equal(direct("previous brake", 8).time, 3);
  assert.ok(direct("next brake", 8).error);
  assert.ok(Math.abs(direct("ANT sector two").time - 4.3) < 1e-6);
  assert.equal(direct("fastest S3").time, 8);
  assert.equal(direct("jump to 0:05.85 onboard").camera, "onboard");
  assert.equal(direct("jump to 0:05.85 onboard").time, 5.85);
  for (const q of cues.suggestions)
    assert.ok(Number.isFinite(direct(q).time), q);
});

test("corner gains respect order, sign and the reference driver's clock", () => {
  const action = direct("Where did Max gain the most time on Kimi?");
  assert.equal(action.code, "VER");
  assert.equal(action.rival, "ANT");
  assert.equal(action.camera, "split");
  assert.match(action.text, /VER gained/);
  assert.ok(action.time >= 2 && action.end > action.time);
  assert.ok(direct("Where did Kimi gain on Max?").error);
  assert.match(
    direct("Where did Kimi lose the most time to Max?").text,
    /VER gained/,
  );
});

test("missing inputs and gaps do not create a brake event or infer a winner", () => {
  const x = {
    ...a,
    quality: {
      gaps: [
        [0.7, 1.1],
        [5.1, 6.1],
      ],
    },
  };
  const missing = getDirectorCues({ drivers: [x] }, "VER");
  assert.ok(directReplay("brake", missing).error);
  assert.ok(directReplay("biggest gain", missing).error);
  assert.doesNotMatch(directReplay("top speed", missing).text, /292/);
});

test("ambiguous, unknown or unsupported requests cannot seek a guessed event", () => {
  const twins = getDirectorCues(
    { drivers: [a, b, { ...b, code: "RAI", name: "Kimi Räikkönen" }] },
    "VER",
    "ANT",
  );
  assert.ok(directReplay("Kimi top speed", twins).error);
  assert.equal(directReplay("Raikkonen top speed", twins).code, "RAI");
  for (const q of [
    "show Lewis top speed",
    "DRS on lap 7",
    "lap 25",
    "fastest sector 4",
    "1:02",
    "0:72",
    "-1s",
    "2024 fastest lap",
    "qualifying",
    "go to lap zero",
  ])
    assert.ok(direct(q).error, q);
});

test("full race index supports official lap and sector starts and verified timing moments outside the loaded window", () => {
  const index = {
    manifest: { duration_s: 500, session_id: "race" },
    entries: new Map([
      ["VER", a],
      ["ANT", b],
    ]),
    byDriver: new Map([
      ["VER", [{ lap: 21, start: 220, duration: 76, sectors: [20, 31, 25] }]],
      ["ANT", [{ lap: 21, start: 221, duration: 75, sectors: [21, 29, 25] }]],
    ]),
  };
  const full = getDirectorCues(
    {
      session_id: "race",
      index,
      drivers: [{ ...a, segment: true }],
      moments: [{ a: "VER", b: "ANT", first: 21, last: 23, kind: "pit" }],
    },
    "VER",
    "ANT",
  );
  const ask = (q) => directReplay(q, full);
  assert.equal(ask("show Kimi lap twenty one").time, 221);
  assert.equal(ask("fastest sector 2").time, 242);
  assert.equal(ask("pit cycle").time, 220);
  assert.equal(ask("race moment 1").rival, "ANT");
  assert.equal(ask("fastest lap").code, "ANT");
  assert.match(ask("biggest gain").text, /ANT set a lap time 1.000/);
  assert.match(ask("top speed").text, /window/);
  assert.ok(ask("Kimi top speed").error);
  assert.ok(ask("lead change").error);
  assert.ok(ask("moment 4").error);
  assert.ok(
    getDirectorCues({ index, session_id: "other", drivers: [a] }).error,
  );
});
