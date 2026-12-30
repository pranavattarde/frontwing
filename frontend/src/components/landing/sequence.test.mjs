import test from "node:test";
import assert from "node:assert/strict";
import { streamline, tunnel } from "./tunnel.js";
import { PerspectiveCamera, Vector3 } from "three";
import { makePicker } from "../studio/inspection.js";
import { frameCar, inspectionShot } from "./inspection.js";
import { wingFlow } from "./wingFlow.js";
import {
  chapterAt,
  finish,
  restingPoint,
  shotAt,
  stations,
  storyPoint,
} from "./sequence.js";

test("landing controls pick the displayed part with the actual off-axis lens", () => {
  const origin = new Vector3(-0.33, 0.51, 0);
  const bounds = { left: -0.45, right: 0.39, bottom: -0.11, top: 0.1 };
  const parts = {
    front: [-2.55, 0.21, 0],
    rear: [2.16, 0.94, 0.22],
    wheels: [-1.7, 0.375, 0.81],
    steering: [-1, 0.627, 0],
  };
  for (const [width, height] of [
    [1440, 759],
    [390, 680],
    [760, 265],
  ]) {
    const c = new PerspectiveCamera(32, width / height, 0.05, 40);
    const mobile = width <= 720;
    const pick = makePicker(c);
    const frame = (shot) => {
      c.position
        .setFromSphericalCoords(8.6, Math.PI / 2 - shot.pitch, shot.yaw)
        .add(origin);
      c.lookAt(origin);
      c.rotateZ(shot.bank);
      c.updateMatrixWorld();
      frameCar(c, shot, new Vector3(), bounds, 1);
    };
    frame(shotAt(0, mobile));
    for (const [part, coords] of Object.entries(parts)) {
      const p = new Vector3(...coords).project(c);
      assert.equal(pick(p.x, p.y), part);
    }
    const inspect = inspectionShot(),
      snap = (_a, b) => b;
    for (const part of Object.keys(parts)) {
      const shot = shotAt(0, mobile);
      assert.equal(inspect(shot, part, snap, 1, mobile, 0), false);
      frame(shot);
      const { x, y, z } = shot.detail;
      const target = new Vector3(x, y, z).project(c);
      assert.ok(Math.abs(target.x) < 1e-6 && Math.abs(target.y - 0.06) < 1e-6);
      assert.equal(shot.lift, part === "steering" ? 1 : 0);
      if (part === "steering") assert.equal(y, 0.627 + 1.7);
    }
    const wide = shotAt(0, mobile);
    inspect(wide, null, snap, 1, mobile, 0);
    assert.deepEqual(wide, shotAt(0, mobile));
  }
});

test("front wing ribbons respond to the flap and mirror at both endplates", () => {
  const flow = wingFlow();
  const { geometry, material } = flow.mesh;
  const { position, stream } = geometry.attributes;
  assert.equal(position.count, stream.count);
  assert.ok(geometry.index.array.every((i) => i < position.count));
  for (let i = 0; i < position.count / 2; i++) {
    const j = (i ^ 1) + position.count / 2;
    assert.equal(position.getX(i), position.getX(j));
    assert.equal(position.getZ(i), -position.getZ(j));
    assert.ok(stream.getZ(i) >= 0 && stream.getZ(i) <= 0.19);
  }
  flow.update(0.65, 0.4, 1);
  assert.equal(material.uniforms.flap.value, 0.65);
  assert.equal(material.uniforms.travel.value, 0.4);
  flow.dispose();
});

test("the airflow clears the wheels and intake, and mirrors across the chassis", () => {
  for (const x of [-1.7, 1.7]) {
    assert.ok(streamline(x, 0.88, 0)[2] > 1);
    assert.ok(streamline(x, 0.61, 0)[1] > 0.75);
    assert.equal(streamline(x, -0.61, 0)[2], -streamline(x, 0.61, 0)[2]);
  }
  assert.ok(streamline(0, 0, 0)[1] > 1.23);
  for (const lite of [true, false]) {
    const air = tunnel(lite);
    const { geometry, material } = air.mesh;
    const vertices = geometry.attributes.position;
    assert.equal(vertices.count, geometry.attributes.stream.count);
    assert.ok(vertices.array.every(Number.isFinite));
    assert.ok(geometry.index.array.every((i) => i < vertices.count));
    air.update(0.8, 0.5);
    assert.equal(material.uniforms.power.value, 0.8);
    assert.equal(material.uniforms.travel.value, 0.5);
    air.dispose();
  }
});

test("each chapter maps to its original scroll position regardless of the viewport", () => {
  assert.equal(stations.length, 6);
  for (const extent of [1280, 2160, 3550]) {
    for (let i = 0; i <= finish; i++) {
      assert.equal(storyPoint(72 + (i * extent) / finish, 72, extent), i);
    }
    assert.equal(storyPoint(-260, 72, extent), 0);
    assert.equal(storyPoint(200 + extent, 72, extent), finish);
  }
  assert.equal(storyPoint(100, 0, 0), 0);
});

test("two cars, disassembly, steering close-up and final reassembly are reversible", () => {
  const shots = stations.map((_, index) => shotAt(index));
  assert.deepEqual(
    shots.map((s) => s.ghost),
    [0, 0, 1, 0, 0, 0],
  );
  assert.deepEqual(
    shots.map((s) => s.exploded),
    [0, 0, 0, 1, 1, 0],
  );
  assert.deepEqual(
    shots.map((s) => s.cockpit),
    [0, 0, 0, 0, 1, 0],
  );
  assert.equal(shots[5].lift, 0);
  for (let i = finish; i >= 0; i--) assert.deepEqual(shotAt(i), shots[i]);
  assert.deepEqual(shotAt(2, false, 0), shots[2]);
});

test("a pause settles on readable copy within the same chapter", () => {
  for (let step = 0; step <= 500; step++) {
    const p = step / 100,
      rest = restingPoint(p);
    assert.equal(chapterAt(rest), chapterAt(p));
    assert.ok(Math.abs(rest - chapterAt(p)) < 0.14);
    assert.equal(restingPoint(rest), rest);
  }
});

test("both camera paths stay continuous, finite and inside the stage", () => {
  for (const mobile of [false, true]) {
    let previous = shotAt(0, mobile);
    for (let n = 1; n <= 5000; n++) {
      const s = shotAt(n / 1000, mobile);
      for (const key of Object.keys(s)) {
        assert.ok(Number.isFinite(s[key]));
        assert.ok(Math.abs(s[key] - previous[key]) < 0.02, key);
      }
      assert.ok(s.x - s.w / 2 >= 0 && s.x + s.w / 2 <= 1);
      assert.ok(s.y - s.h / 2 >= 0 && s.y + s.h / 2 <= 1);
      previous = s;
    }
  }
});
