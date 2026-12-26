import test from "node:test";
import assert from "node:assert/strict";
import { angles, nearestAngle, stepPose } from "./camera.js";

test("orbit resets take the shortest path even after multiple complete turns", () => {
  for (const from of [-33, -10, 0, 9.9, 43])
    for (const { yaw } of angles) {
      const end = nearestAngle(from, yaw);
      assert.ok(Math.abs(end - from) <= Math.PI);
      assert.ok(Math.abs(Math.cos(end - yaw) - 1) < 1e-8);
    }
});
test("camera smoothing is time based, settles exactly, and can snap without animation", () => {
  const [start, target] = angles;
  const a = stepPose(start, target, 16);
  const b = stepPose(stepPose(start, target, 8), target, 8);
  assert.ok(Math.abs(a.yaw - b.yaw) < 1e-10);
  assert.ok(Math.abs(a.pitch - b.pitch) < 1e-10);
  let p = start;
  for (let i = 0; i < 65; i++) p = stepPose(p, target, 16);
  assert.deepEqual(p, { yaw: target.yaw, pitch: target.pitch });
  assert.deepEqual(stepPose(start, target, 0, true), p);
});
