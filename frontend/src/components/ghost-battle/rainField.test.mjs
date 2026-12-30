import test from "node:test";
import assert from "node:assert/strict";
import { createSprayField, rainSeeds } from "./rainField.js";
import { prepareMotion } from "./replayMath.js";

function fieldFor(n) {
  const models = new Map();
  const motions = Array.from({ length: n }, (_, i) => {
    const code = "D" + i;
    const telemetry = [0, 1, 2].map((t) => ({
      t,
      x: i,
      y: 0,
      z: -25 * t,
      s: 90,
    }));
    models.set(code, { visible: true, position: { distanceTo: () => i * 2 } });
    return { driver: { code, telemetry }, points: prepareMotion(telemetry) };
  });
  return { motions, models };
}

test("rain, spray origins and ages are unchanged after a rewind", () => {
  assert.deepEqual(rainSeeds(6), rainSeeds(6));
  const { motions, models } = fieldFor(1);
  const field = createSprayField(false);
  function paint(t) {
    const count = field.fill(motions, models, t, {}, 1);
    return [field.origin.slice(0, count * 4), field.plume.slice(0, count * 4)];
  }
  const replay = paint(0.914);
  assert.ok(replay[0].length > 4);
  assert.ok(replay[0][2] > replay[0][6], "older spray starts behind the car");
  assert.equal(replay[1][1], 25, "recorded km/h converted to m/s");
  assert.deepEqual(paint(0.914), replay);
  paint(1.32);
  assert.deepEqual(paint(0.914), replay);
});

test("wake follows each driver's own distance or offset clock", () => {
  const { motions, models } = fieldFor(2);
  const field = createSprayField(false);
  motions[0].driver.timeAtDistance = (d) => d / 2;
  motions[1].driver.start_offset_s = 0.25;
  const count = field.fill(motions, models, 1, {}, 1);
  assert.equal(field.origin[2], 12.5);
  assert.equal(field.origin[2 * count + 2], 18.75);
});

test("no fresh wake from hidden cars, stationary tyres, missing speed or rejected GPS", () => {
  const { motions, models } = fieldFor(5);
  const field = createSprayField(true);
  models.get("D0").visible = false;
  motions[1].driver.car_samples = [{ t: 1, s: 0 }];
  motions[2].driver.car_samples = [{ t: 1, s: null }];
  motions[3].driver.segment = true;
  motions[3].driver.quality = { gaps: [[0, 2]] };
  models.get("D4").position.distanceTo = () => 205;
  assert.equal(field.fill(motions, models, 1, {}, 1), 0);
});

test("spray field reuses its fixed-size buffers and prioritises cars near the camera", () => {
  const { motions, models } = fieldFor(22);
  const mobile = createSprayField(true);
  const desktop = createSprayField(false);
  const origin = mobile.origin;
  const n = mobile.fill(motions.reverse(), models, 1, {}, 1);
  assert.equal(n * 4, origin.length);
  assert.equal(origin[0], 0);
  assert.equal(origin.at(-4), 3);
  assert.ok(desktop.fill(motions, models, 1, {}, 1) > n);
  mobile.fill(motions, models, 2, {}, 1);
  assert.equal(mobile.origin, origin);
});
