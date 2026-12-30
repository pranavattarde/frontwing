import assert from "node:assert/strict";
import test from "node:test";
import { sessionWeather, weatherLabel } from "./sessionWeather.js";

test("observations belong to the exact race and never describe an individual lap", () => {
  const monaco = sessionWeather("2023_monaco_gp_race");
  assert.deepEqual(monaco, {
    samples: 176, rain: true, air: [23, 26.3], track: [27.2, 48.3],
  });
  assert.equal(weatherLabel(monaco), "Session · Air 23–26.3°C · Track 27.2–48.3°C · Rain recorded");
  assert.equal(sessionWeather("2024_monaco_gp_race").rain, false);
  assert.equal(sessionWeather("2023_monaco_gp_sprint"), null);
  assert.equal(sessionWeather("2023_12_sprint"), null);
  assert.equal(sessionWeather("constructor"), null);
  assert.equal(weatherLabel(null), null);
});

test("older race IDs and their published slugs resolve to the same readings", () => {
  const recorded = sessionWeather("2024_13_race");
  assert.equal(recorded.samples, 165);
  assert.deepEqual(recorded, sessionWeather("2024_hungarian_gp_race"));
});

test("corrections take priority and partial channels stay unknown", () => {
  const updated = sessionWeather("2023_monaco_gp_race", {
    samples: 1, rain: null, air: [null, null], track: [27, 27],
  });
  assert.equal(weatherLabel(updated), "Session · Track 27°C");
  assert.equal(sessionWeather("2030_unknown_gp_race", {samples: 0, rain: false}), null);
  assert.equal(sessionWeather("2030_unknown_gp_race", {samples: 3, track: [30, 20]}), null);
  assert.equal(sessionWeather("2030_unknown_gp_race", {samples: 2, rain: "false"}), null);
  assert.equal(sessionWeather("2023_monaco_gp_race", {samples: 0}).samples, 176);
});
