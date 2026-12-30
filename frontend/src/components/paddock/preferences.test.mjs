import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parsePreferences,
  chooseField,
  ghostUrl,
  sceneFrom,
  sceneUrl,
  toggleChoice,
} from "./preferences.js";
test("shared moments preserve a chosen rival, lighting and tracing", () => {
  const scene = {
    rival: "HAM",
    light: "dusk",
    lines: true,
    wet: true,
    cockpit: true,
    visor: false,
    mirrors: false,
    motion: false,
  };
  const shared = sceneUrl(
    ghostUrl("race", ["PIA", "ANT", "HAM"], 1, "ANT", "split"),
    scene,
  );
  assert.deepEqual(
    sceneFrom(new URL(shared, "https://example.org").searchParams),
    scene,
  );
  assert.deepEqual(
    sceneFrom(new URLSearchParams("light=bad&against=invalid")),
    { rival: null, light: "day", lines: false },
  );
});
test("personal classification follows a driver across teams and merges team selections", () => {
  const race = [
    { code: "ANT", team: "Mercedes" },
    { code: "RUS", team: "Mercedes" },
    { code: "VER", team: "Red Bull" },
    { code: "LEC", team: "Ferrari" },
  ];
  const prefs = { drivers: ["VER", "ANT"], teams: ["Mercedes"] };
  assert.deepEqual(chooseField(race, prefs), race.slice(0, 3));
  assert.deepEqual(toggleChoice(prefs.drivers, "ANT"), ["VER"]);
});
test("saved moments allow only local replay paths and hold the paused clock", () => {
  const url = ghostUrl(
    "2026_qatar_gp_race",
    ["ANT", "VER"],
    2.71828,
    "VER",
    "split",
  );
  const saved = parsePreferences(
    JSON.stringify({
      saved: [
        null,
        { url: "//external.com", label: "bad" },
        { label: "good", url },
      ],
    }),
  ).saved;
  assert.deepEqual(saved, [{ url, label: "good" }]);
  const params = new URL(url, "https://example.org").searchParams;
  assert.equal(params.get("t"), "2.718");
  assert.equal(params.get("driver"), "VER");
  assert.equal(params.get("view"), "split");
  assert.deepEqual(parsePreferences("bad").teams, []);
});
