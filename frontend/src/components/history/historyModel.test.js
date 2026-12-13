import assert from "node:assert/strict";
import test from "node:test";
import {
  eventsFor,
  formatMetric,
  paceChange,
  scaleFor,
} from "./historyModel.js";

const race = (round, circuit_id, session_id) => ({
  round,
  circuit_id,
  session_id,
});
test("align races at the same circuit after calendar changes and keep venue repeats", () => {
  const first = {
    rounds: [race(1, "a", "jan"), race(3, "a", "mar"), race(2, "b", "feb")],
  };
  const past = { rounds: [race(1, "b", "old"), race(2, "c", "extra")] };
  const slots = eventsFor([first, past], false);
  assert.deepEqual(
    slots.map((s) => s.rows.map((r) => r?.session_id)),
    [
      ["jan", undefined],
      ["feb", "old"],
      ["mar", undefined],
      [undefined, "extra"],
    ],
  );
});
test("team development preserves missing entries and exact sessions", () => {
  const left = { rounds: [race(2, "a", "2")] };
  const right = { rounds: [race(1, "a", "1"), race(2, "a", "2")] };
  const events = eventsFor([left, right], true);
  assert.deepEqual(
    events.map((e) => e.id),
    ["1", "2"],
  );
  assert.equal(events[0].rows[0], null);
  assert.equal(events[1].rows[0], left.rounds[0]);
});
test("pace scale puts faster laps at the top, excludes missing values and shows zero", () => {
  const events = [
    {
      rows: [{ pace_pct: -0.2, points: 0 }, null, { pace_pct: -1, points: 15 }],
    },
  ];
  const pace = scaleFor(events, "pace_pct");
  assert.ok(pace.ticks.includes(0));
  assert.ok(pace.y(-1) < pace.y(-0.2));
  const points = scaleFor(events, "points");
  assert.ok(points.y(15) < points.y(0));
  assert.equal(scaleFor(events, "brake_pct"), null);
  assert.equal(formatMetric(null, "points"), "N/A");
  assert.equal(formatMetric(0, "points"), "0");
});
test("pace movement compares distinct windows of available races only", () => {
  const rows = [2, 1, null, 3, -1, -2, 0]
    .map((pace_pct, round) => ({ pace_pct, round }))
    .reverse();
  assert.deepEqual(paceChange(rows), { change: -3, count: 3 });
  assert.equal(paceChange(rows.slice(0, 3)), null);
});
