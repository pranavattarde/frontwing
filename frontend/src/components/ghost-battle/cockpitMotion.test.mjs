import test from "node:test";
import assert from "node:assert/strict";
import { headAtTime } from "./cockpitMotion.js";
import { sampleAtTime } from "./replayMath.js";
const read = (lock, decel = 0, contact = 0, t = 1.02) => {
  const steer = [
    { t: 0, lock },
    { t: 2, lock },
  ];
  const samples = [
    { t: 0, s: 180 + decel },
    { t: 2, s: 180 - decel },
  ];
  return headAtTime({ steer }, samples, sampleAtTime(samples, t), contact, {});
};
test("the driver's gaze and lean follow each corner with bounded movement", () => {
  const left = read(0.065),
    right = read(-0.065);
  for (const key of ["x", "roll", "yaw"]) {
    assert.ok(left[key] > 0);
    assert.equal(left[key], -right[key]);
  }
  assert.ok(left.yaw < 0.15 && left.roll < 0.05 && left.x < 0.02);
  assert.equal(read(0).yaw, 0);
});
test("forward inertia under braking, settling back under acceleration", () => {
  const brake = read(0, 80),
    accelerate = read(0, -32);
  assert.ok(brake.z > 0 && brake.pitch < 0 && brake.y < 0);
  assert.ok(accelerate.z < 0 && accelerate.pitch > 0);
  assert.equal(read(0).z, 0);
});
test("only a tyre strike vibrates the camera, with repeatable phase at any seek", () => {
  const hit = read(0, 0, 1);
  assert.ok(Math.abs(hit.y) > 0 && Math.abs(hit.y) < 0.007);
  assert.equal(hit.roll, -read(0, 0, -1).roll);
  assert.notEqual(hit.y, read(0, 0, 1, 1.04).y);
  assert.deepEqual(hit, read(0, 0, 1));
  assert.deepEqual(read(0), read(0, 0, 0, 1.04));
});
