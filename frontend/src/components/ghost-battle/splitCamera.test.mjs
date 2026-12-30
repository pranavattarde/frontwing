import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import { createSplitPass } from "./splitCamera.js";

function setup(width, height) {
  const cars = new Map(["A", "B", "C"].map(code => [code, new THREE.Group()]));
  const panes = [];
  let clipping = false;
  const viewport = new THREE.Vector4(1, 3, 12, 7);
  const scissor = new THREE.Vector4(2, 4, 20, 11);
  const dpr = 1.25;
  const gl = {
    getPixelRatio: () => dpr,
    getDrawingBufferSize: v => v.set(width, height),
    getScissorTest: () => clipping,
    setScissorTest: value => { clipping = value; },
    getViewport: v => v.copy(viewport),
    setViewport: (...v) => v.length === 1 ? viewport.copy(v[0]) : viewport.set(...v),
    getScissor: v => v.copy(scissor),
    setScissor: (...v) => v.length === 1 ? scissor.copy(v[0]) : scissor.set(...v),
    clear: () => panes.push(null),
    render: (_, camera) => {
      assert.ok(clipping && viewport.equals(scissor));
      panes.push({
        camera: camera.clone(),
        box: viewport.clone().multiplyScalar(dpr).round().toArray(),
        visible: [...cars].filter(([, car]) => car.visible).map(([code]) => code),
      });
    },
  };
  const draw = createSplitPass();
  return {
    cars, panes, gl,
    frame: cockpit => draw({ gl, size: { width, height } }, cars, "A", "B", 1, cockpit),
    restored: () => {
      assert.equal(clipping, false);
      assert.deepEqual(viewport.toArray(), [1, 3, 12, 7]);
      assert.deepEqual(scissor.toArray(), [2, 4, 20, 11]);
    },
  };
}

test("portrait panes stack primary first, with independent helmet movement and no seam", () => {
  const { cars, panes, frame, restored } = setup(390, 801);
  const car = cars.get("A");
  const head = { x: 0.01, y: -0.005, z: 0.02, yaw: 0.08, pitch: -0.03, roll: 0.025 };
  car.position.set(3, 1, 4);
  car.rotation.set(0.1, 1, 0, "YXZ");
  car.userData.head = head;
  frame(true);
  restored();
  assert.deepEqual(panes.map(p => p.box), [[0, 400, 390, 401], [0, 0, 390, 400]]);
  assert.deepEqual(panes.map(p => p.visible), [["A"], ["B"]]);
  const world = v => v.multiplyScalar(1.16).applyQuaternion(car.quaternion).add(car.position);
  const expected = new THREE.PerspectiveCamera();
  expected.position.copy(world(new THREE.Vector3(head.x, 0.823 + head.y, 0.685 + head.z)));
  expected.lookAt(world(new THREE.Vector3(
    head.x + 2.515 * Math.tan(head.yaw), head.y + 0.32 + 2.515 * Math.tan(head.pitch), head.z + 3.2,
  )));
  expected.rotateZ(head.roll);
  assert.ok(expected.position.distanceTo(panes[0].camera.position) < 1e-9);
  assert.ok(expected.quaternion.angleTo(panes[0].camera.quaternion) < 1e-7);
  assert.equal(panes[1].camera.position.x, 0);
  assert.equal(panes[1].camera.position.y, 0.823 * 1.16);
  assert.equal(panes[1].camera.position.z, 0.685 * 1.16);
  const neutral = new THREE.PerspectiveCamera();
  neutral.position.copy(panes[1].camera.position);
  neutral.lookAt(0, 0.32 * 1.16, 3.2 * 1.16);
  assert.ok(neutral.quaternion.angleTo(panes[1].camera.quaternion) < 1e-7);
});

test("narrow side-by-side panes use individual aspect ratios and T-cam ignores the helmet", () => {
  const { frame, panes, cars } = setup(1241, 800);
  cars.get("B").userData.head = { x: 0.1, y: 0, z: 0, yaw: 0.1, pitch: 0, roll: 0 };
  frame(true);
  assert.deepEqual(panes.map(p => p.box), [[0, 0, 620, 800], [620, 0, 621, 800]]);
  assert.equal(panes[1].camera.aspect, 621 / 800);
  assert.ok(panes[1].camera.fov > 100 && panes[1].camera.fov <= 108);
  assert.equal(panes[1].camera.position.x, 0.1 * 1.16);
  frame(false);
  assert.equal(panes[3].camera.position.y, 1.23 * 1.16);
  assert.equal(panes[3].camera.position.x, 0);
  assert.ok(panes[3].camera.fov <= 93);
});

test("a missing trace clears one pane and failed draws restore visibility and scissor", () => {
  const { frame, gl, restored, cars, panes } = setup(1600, 800);
  cars.get("A").visible = false;
  frame(true);
  assert.equal(panes[0], null);
  assert.deepEqual(panes[1].visible, ["B"]);
  gl.render = () => { throw Error("GPU reset"); };
  assert.throws(() => frame(true), /GPU reset/);
  restored();
  assert.deepEqual([...cars.values()].map(car => car.visible), [false, true, true]);
});
