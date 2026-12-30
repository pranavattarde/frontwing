import { test } from "node:test";
import assert from "node:assert/strict";
import { reflect, shouldRefresh, mirrorSpan } from "./mirrorView.js";

test("mirror view includes a shared strip of traffic directly behind", () => {
  assert.ok(mirrorSpan > 0.5 && mirrorSpan < 0.75);
});
test("paused seeks, reverse seeks and driver changes refresh even in the mobile budget", () => {
  const last = { selected: "VER", at: 1000, time: 4.5 };
  const due = (code, t, playing, now, mobile = true) =>
    shouldRefresh(last, code, t, playing, now, mobile);
  assert.ok(shouldRefresh(null, "VER", 4.5, true, 0, true));
  assert.equal(due("VER", 4.5, true, 1200), false);
  assert.equal(due("VER", 4.59, true, 1090), false);
  assert.equal(due("VER", 4.59, true, 1090, false), true);
  assert.equal(due("VER", 4.6, true, 1100), true);
  assert.equal(due("VER", 4.51, false, 1001), true);
  assert.equal(due("LEC", 4.5, true, 1001), true);
  assert.equal(due("VER", 1.2, true, 1001), true);
  assert.equal(due("VER", 27, true, 1001), true);
  assert.equal(shouldRefresh(last, "VER", 4.62, true, 1120, true, 120), false);
  assert.equal(shouldRefresh(last, "VER", 4.74, true, 1240, true, 120), true);
});
test("rear pass hides the followed car and the mirror texture and restores all state even on failure", () => {
  const owner = { visible: true },
    mirrors = { visible: true },
    other = { visible: true };
  const output = {},
    target = {},
    scene = {},
    camera = {};
  let active = output;
  const gl = {
    getRenderTarget: () => active,
    getActiveCubeFace: () => 3,
    getActiveMipmapLevel: () => 1,
    setRenderTarget(next, face, level) {
      active = next;
      if (next === output) {
        assert.equal(face, 3);
        assert.equal(level, 1);
      }
    },
    render(world, lens) {
      assert.equal(world, scene);
      assert.equal(lens, camera);
      assert.equal(active, target);
      assert.ok(!owner.visible && !mirrors.visible && other.visible);
      throw Error("test");
    },
  };
  assert.throws(
    () => reflect(gl, scene, camera, target, owner, mirrors),
    /test/,
  );
  assert.ok(owner.visible && mirrors.visible && other.visible);
  assert.equal(active, output);
});
