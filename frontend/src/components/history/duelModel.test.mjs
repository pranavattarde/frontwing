import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  comparePace,
  duelRoster,
  duelPair,
  venueHistory,
} from "./duelModel.js";

const driver = (code, ms, team) => ({ code, team, times: Array(10).fill(ms) });
const race = (round = 1, delta = 250) => ({
  id: "gp-" + round,
  year: 2025,
  round,
  name: "British Grand Prix",
  drivers: [
    driver("AAA", 90000, "Team A"),
    driver("BBB", 90000 + delta, "Team A"),
    driver("CCC", 90100, "Team B"),
    driver("DDD", 89900, "Team D"),
    driver("EEE", 90000, "Team E"),
    driver("FFF", 90200, "Team F"),
  ],
});

test("explicit choices and favourites take priority over the most frequent actual teammate", () => {
  const calendar = [race(1), race(2), race(3)];
  calendar[2].drivers[1].team = "Other";
  calendar[2].drivers[2].team = "Team A";
  const pair = (prefs, a, b) =>
    duelPair(calendar, duelRoster(calendar), prefs, a, b);
  const favourite = pair({ drivers: ["UNKNOWN", "AAA"] });
  assert.equal(favourite.driver, "AAA");
  assert.equal(favourite.rival.code, "BBB");
  assert.equal(favourite.rival.team, 2);
  assert.equal(pair({ teams: ["Team D"] }).driver, "DDD");
  assert.equal(pair({ drivers: ["AAA", "CCC"] }).rival.code, "CCC");
  assert.equal(pair({ drivers: ["CCC"] }, "AAA", "FFF").rival.code, "FFF");
  assert.notEqual(pair({}, "AAA", "AAA").rival.code, "AAA");
});

test("matching excludes starts, stint changes, wet laps, implausible samples and gaps", () => {
  const event = race();
  const [a, b] = event.drivers;
  a.stints = [
    { first: 1, last: 3, compound: "MEDIUM" },
    { first: 4, last: 10, compound: "HARD" },
  ];
  b.stints = [{ first: 1, last: 2, compound: "INTERMEDIATE" }];
  a.times[4] = 120000;
  const [record] = comparePace([event], "AAA", "BBB").rows;
  assert.equal(record.count, 5);
  assert.equal(record.delta, 250);
  assert.equal(record.wins, 5);
  assert.equal(record.example.lap, 6);
  a.times[5] = null;
  const sparse = comparePace([event], "AAA", "BBB");
  assert.equal(sparse.total, 0);
  assert.equal(sparse.rows[0].count, 4);
  assert.equal(sparse.delta, null);
  assert.equal(sparse.strongest, null);
  assert.equal(sparse.rows[0].example, null);
  assert.equal(comparePace([race()], "AAA", "ABSENT").rows[0].both, false);
  const small = race();
  small.drivers.length = 4;
  assert.equal(comparePace([small], "AAA", "BBB").rows[0].count, 0);
});

test("each round carries equal weight and recent form compares nonoverlapping blocks", () => {
  const calendar = [100, 100, 300, -100, 200, 500].map((delta, i) =>
    race(i + 1, delta),
  );
  calendar[5].drivers[0].times.length = 6;
  const summary = comparePace([...calendar].reverse(), "AAA", "BBB");
  assert.equal(summary.trend, 100);
  assert.equal(summary.wins, 5);
  assert.equal(summary.total, 50);
  assert.equal(summary.delta, 150);
  assert.equal(summary.strongest.round, 6);
  assert.equal(summary.latest.round, 6);
  const reverse = comparePace(calendar, "BBB", "AAA");
  assert.equal(reverse.trend, -100);
  assert.equal(reverse.delta, -150);
  assert.equal(reverse.wins, 1);
  assert.equal(comparePace(calendar.slice(0, 5), "AAA", "BBB").trend, null);
  assert.equal(comparePace([race(1, 0)], "AAA", "BBB").ties, 1);
});

test("circuit trends follow venues across calendar changes and never merge Madrid with Barcelona", () => {
  const spanish = (year) => ({
    ...race(),
    id: year + "_spanish_gp_race",
    name: "Spanish Grand Prix",
    year,
  });
  const previous = [[spanish(2025)], [spanish(2024)]];
  const current = comparePace([spanish(2026)], "AAA", "BBB").rows[0];
  assert.equal(venueHistory(previous, current, "AAA", "BBB").length, 0);
  const catalunya = { ...race(), year: 2026, name: "Barcelona Grand Prix" };
  const [slot] = comparePace([catalunya], "AAA", "BBB").rows;
  const races = venueHistory(previous, slot, "AAA", "BBB");
  assert.deepEqual(
    races.map((r) => r.year),
    [2024, 2025],
  );
});

test("all bundled seasons can produce a measured pair with valid replay targets", () => {
  const read = (key) =>
    JSON.parse(
      readFileSync(
        new URL("../../../public/archive/" + key + ".json", import.meta.url),
        "utf8",
      ),
    );
  for (const year of read("index").years) {
    const races = read(year);
    const { driver, rival } = duelPair(races, duelRoster(races), {});
    const result = comparePace(races, driver, rival.code);
    assert.ok(result.count > 0 && result.total >= 5, year);
    for (const row of result.rows) {
      if (!row.example) continue;
      const event = races.find((r) => r.session_id === row.id);
      assert.ok(event, year);
      const a = event.drivers.find((d) => d.code === driver);
      const b = event.drivers.find((d) => d.code === rival.code);
      assert.equal(a.times[row.example.lap - 1], row.example.a);
      assert.equal(b.times[row.example.lap - 1], row.example.b);
    }
  }
});
