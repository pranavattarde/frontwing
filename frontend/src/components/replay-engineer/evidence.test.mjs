import test from "node:test";
import assert from "node:assert/strict";
import { explain, engineerRequest } from "./evidence.js";

const driver = {
  code: "AAA",
  lap_number: 4,
  sector_1: "20.000s",
  sector_2: 24,
  sector_3: "19s",
  start_offset_s: 1,
  telemetry: [
    { t: 0, s: 305, d: 0, br: 0 },
    { t: 1, s: 290, d: 75, br: 1 },
    { t: 2, s: 213, d: 155, br: 1 },
    { t: 3, s: 179, d: 210, br: 0 },
  ],
};
const other = {
  ...driver,
  code: "BBB",
  sector_2: 25,
  lap_number: 3,
  start_offset_s: 0,
  telemetry: driver.telemetry.map((p) => ({ ...p, t: p.t * 1.1 })),
};
test("brake onset and sector starts seek the common clock", () => {
  assert.equal(explain("braking", driver, other, 4)[0].time, 2);
  assert.match(explain("braking", driver, other, 4)[0].text, /2.00 s/);
  assert.equal(explain("sectors", driver, other, 4)[0].time, 21);
});
test("elapsed pace includes only the shared distance range", () => {
  assert.match(explain("pace", driver, other, 4)[0].text, /AAA gained/);
  assert.match(explain("pace", driver, other, 1)[0].text, /Seek/);
  assert.match(
    explain("pace", { ...driver, segment: true }, other, 5)[0].text,
    /rolling race clock/,
  );
});
test("outside coverage and gaps produce no invented values", () => {
  assert.match(explain("instant", driver, other, 0)[0].text, /no usable/);
  assert.match(
    explain(
      "instant",
      {
        ...driver,
        telemetry: [
          { t: 0, s: 180 },
          { t: 8, s: 331 },
        ],
      },
      other,
      5,
    )[0].text,
    /no usable/,
  );
  assert.doesNotMatch(explain("instant", driver, other, 3)[0].text, /rpm|gear/);
});
test("AI receives the specific session, current telemetry and lap identity", () => {
  const { context, prompt } = engineerRequest(
    { session_id: "test", year: 2025, grand_prix: "Test GP" },
    driver,
    other,
    2,
    "What changed?",
    explain("instant", driver, other, 2),
  );
  assert.equal(context.session_id, "test");
  assert.deepEqual(
    context.replay.map((r) => r.lap),
    [4, 3],
  );
  assert.match(prompt, /2025 Test GP/);
  assert.match(prompt, /290 km\/h/);
});
