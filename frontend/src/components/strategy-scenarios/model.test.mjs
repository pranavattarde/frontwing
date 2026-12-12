import test from "node:test";
import assert from "node:assert/strict";
import { accuracy, comparePlans, raceFit } from "./model.js";
import { planLink, readPlan } from "./planLink.js";

test("shared pit plans restore both stop choices and reject malformed or stale data", () => {
  const drivers = [{ code: "AAA", last_lap: 45 }];
  const plan = {
    driver: "AAA",
    pit: 14,
    target: "MEDIUM",
    alt: 19,
    altTyre: "HARD",
    weather: "damp",
    rain: 26,
    neutral: "vsc",
    neutralLap: 12,
    gap: 0,
    loss: 21.5,
    wearScale: 95,
  };
  const search = new URL(planLink("round", plan), "https://example.test")
    .search;
  assert.deepEqual(readPlan(search, drivers), plan);
  assert.equal(readPlan(search, []), null);
  assert.equal(readPlan(search.replace("alt=19", "alt=62"), drivers), null);
  assert.equal(readPlan(search.replace("HARD", "unknown"), drivers), null);
  assert.equal(
    readPlan(search.replace("loss=21.5", "loss=NaN"), drivers),
    null,
  );
});

const config = {
  first: "MEDIUM",
  end: 40,
  a: { lap: 12, tyre: "HARD" },
  b: { lap: 18, tyre: "HARD" },
  weather: "dry",
  rainLap: 13,
  neutral: "none",
  neutralLap: 12,
  gap: 1.5,
  wearScale: 1,
  fit: raceFit([], [], 12),
  loss: null,
};
test("identical plans have no artificial differences under weather or safety car draws", () => {
  const result = comparePlans({
    ...config,
    a: config.b,
    weather: "wet",
    neutral: "sc",
  });
  assert.equal(result.ahead, 0);
  assert.ok(result.series.every((r) => r.low === 0 && r.high === 0));
});
test("a safety car during only A's stop improves its projected margin and undercut share", () => {
  const normal = comparePlans(config);
  const neutral = comparePlans({ ...config, neutral: "sc" });
  assert.ok(neutral.ahead > normal.ahead);
  assert.ok(neutral.final.median > normal.final.median);
  assert.ok(
    neutral.series.every((r) => r.low <= r.median && r.median <= r.high),
  );
  assert.deepEqual(neutral, comparePlans({ ...config, neutral: "sc" }));
});
test("the same stop on full wets changes from costly on dry tarmac to quick in rain", () => {
  const cfg = { ...config, a: { lap: 18, tyre: "WET" } };
  assert.ok(comparePlans(cfg).final.median < 0);
  assert.ok(comparePlans({ ...cfg, weather: "wet" }).final.median > 0);
});
test("wear and pit priors ignore all laps after a decision and recover when timing is sparse", () => {
  const users = [
    {
      code: "A",
      stints: [
        { first: 1, last: 6, compound: "MEDIUM" },
        { first: 7, last: 10, compound: "HARD" },
      ],
    },
  ];
  const laps = Array.from({ length: 10 }, (_, i) => ({
    driver: "A",
    lap: i + 1,
    duration: 90 + i * 0.06 + ([5, 6].includes(i) ? 9 : 0),
    compound: i < 6 ? "MEDIUM" : "HARD",
  }));
  const prior = raceFit(laps, users, 6);
  assert.deepEqual(prior, raceFit(laps.slice(0, 5), users, 6));
  assert.equal(prior.wear.MEDIUM.count, 3);
  assert.equal(prior.stops, 0);
  assert.equal(prior.loss, 22);
  assert.equal(raceFit(laps, users, 8).stops, 1);
});
test("accuracy uses measured observations only", () => {
  assert.equal(accuracy([]), null);
  assert.deepEqual(
    accuracy([
      { predicted: -2, observed: 1 },
      { predicted: 2, observed: 1 },
      { predicted: 1, observed: null },
    ]),
    { count: 2, mae: 2, median: 2, within: 1 },
  );
});
test("out of range stops are rejected", () => {
  assert.equal(comparePlans({ ...config, end: 18 }), null);
  assert.equal(comparePlans({ ...config, a: { tyre: "SOFT", lap: 0 } }), null);
});
