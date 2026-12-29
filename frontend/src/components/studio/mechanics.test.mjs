import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { createMechanics } from "./mechanics.js";
import { tagJoints, JOINT } from "./articulation.js";
import { fitHardware } from "./hardware.js";
import { bindPointer, inspectionCamera, makePicker } from "./inspection.js";
import { PerspectiveCamera } from "three";

const rig = () => createMechanics(() => {});
test("direct part taps toggle, dragging or cancelling never latches a control", (t) => {
  const m = rig();
  const life = new AbortController();
  const host = new EventTarget();
  host.dataset = {};
  host.getBoundingClientRect = () => ({
    left: 100,
    top: 200,
    width: 300,
    height: 100,
  });
  const send = (type, x = 250) =>
    host.dispatchEvent(
      Object.assign(new Event(type), {
        pointerId: 1,
        isPrimary: true,
        pointerType: "mouse",
        button: 0,
        clientX: x,
        clientY: 250,
      }),
    );
  globalThis.window = new EventTarget();
  t.after(() => {
    life.abort();
    delete globalThis.window;
  });
  bindPointer(
    host,
    m,
    (x, y) => (x === 0 && y === 0 ? "rear" : null),
    life.signal,
  );
  send("pointermove");
  assert.equal(m.snapshot().preview, "rear");
  send("pointerdown");
  send("pointerup");
  assert.equal(m.snapshot().rear, true);
  send("pointerdown");
  send("pointermove", 268);
  send("pointerup");
  assert.equal(m.snapshot().rear, true);
  send("pointerdown");
  send("pointercancel");
  send("pointerup");
  assert.equal(m.snapshot().rear, true);
  send("pointerdown");
  send("pointerup");
  assert.equal(m.snapshot().rear, false);
});
test("hover previews coast down and clicks toggle the motor even under the pointer", () => {
  const m = rig();
  m.preview("wheels");
  assert.equal(m.advance(160), true);
  m.preview(null);
  m.advance(20);
  assert.ok(m.pose.speed > 0);
  assert.equal(m.advance(3000), false);
  m.toggle("wheels");
  m.preview(null);
  assert.equal(m.advance(1000), true);
  m.preview("wheels");
  m.toggle("wheels");
  assert.equal(m.advance(3000), false);
  assert.equal(m.pose.speed, 0);
});
test("wheel displacement does not depend on refresh rate", () => {
  const m = rig(),
    n = rig();
  m.toggle("wheels");
  n.toggle("wheels");
  for (let i = 0; i < 30; i++) m.advance(1000 / 30);
  for (let i = 0; i < 120; i++) n.advance(1000 / 120);
  assert.ok(Math.abs(m.pose.angle - n.pose.angle) < 1e-9);
});
test("steering cycles both directions and neutral while flaps stay independent", () => {
  const m = rig();
  m.preview("rear");
  m.advance(500);
  assert.ok(m.pose.rear > 0.98);
  m.toggle("rear");
  m.preview("front");
  m.advance(500);
  assert.ok(m.pose.front > 0.98);
  m.preview(null);
  for (const direction of [1, -1, 0]) {
    m.toggle("steering");
    m.advance(1500);
    m.advance(16);
    assert.equal(Math.sign(m.pose.lock), direction);
    assert.equal(m.pose.front, 0);
    assert.equal(m.pose.rear, 1);
  }
  m.inspect();
  assert.equal(m.snapshot().inspect, true);
  m.reset();
  assert.equal(m.snapshot().inspect, false);
  assert.equal(m.snapshot().rear, false);
});
test("pause stops the motor, ignores hover and leaves explicit steps operable", () => {
  const m = rig();
  m.toggle("wheels");
  m.advance(512);
  m.setQuiet(true);
  m.preview("front");
  assert.equal(m.advance(16), false);
  assert.equal(m.pose.front, 0);
  assert.equal(m.pose.speed, 0);
  const before = m.pose.angle;
  m.toggle("wheels");
  m.toggle("rear");
  assert.equal(m.advance(16), false);
  assert.equal(m.pose.angle, (before + Math.PI / 2) % (2 * Math.PI));
  assert.equal(m.pose.rear, 1);
  m.setQuiet(false);
  assert.equal(m.advance(512), false);
});
test("close-up sightlines target the intended component", () => {
  const camera = new PerspectiveCamera(25, 2, 0.1, 28);
  const pick = makePicker(camera),
    frame = inspectionCamera();
  for (const selected of ["wheels", "steering", "front", "rear"]) {
    frame(
      camera,
      { inspect: true, selected, quiet: true },
      16,
      [-0.725, 0.39, -0.33, 0.5, 0, 3, 0, 0],
    );
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    assert.equal(pick(0, 0), selected);
  }
});

// Count complete surfaces against the *original* triangles, independently of
// how the paint pass chooses them. Any partially retained surface is a tear.
function countDetails(original, geometry) {
  const edges = [];
  for (let i = 0; i < original.length; i += 3) {
    const a = original[i],
      b = original[i + 1],
      c = original[i + 2];
    (edges[a] ??= []).push(b);
    (edges[b] ??= []).push(c);
    (edges[c] ??= []).push(a);
  }
  const remaining = new Set(geometry.index.array);
  let fixed = 0,
    steering = 0,
    retained = 0;
  for (const first of remaining) {
    if (geometry.attributes.joint.getX(first) === JOINT.steering) steering++;
    else fixed++;
    const pending = [first];
    while (pending.length) {
      const vertex = pending.pop();
      if (!edges[vertex]) continue;
      assert.ok(remaining.delete(vertex), "detail lost part of its surface");
      retained += edges[vertex].length;
      for (const next of edges[vertex]) pending.push(next);
      edges[vertex] = null;
    }
  }
  assert.equal(retained, geometry.index.count, "incomplete triangle set");
  return { fixed, steering };
}

for (const file of ["fw", "fw-lite"])
  test(
    file +
      " retains the RB22 details, four wheels and no triangles spanning joints",
    async () => {
      const data = readFileSync(
        new URL("../../../public/studio/" + file + ".glb", import.meta.url),
      );
      const { scene } = await new GLTFLoader()
        .setMeshoptDecoder(MeshoptDecoder)
        .parseAsync(
          data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
          "",
        );
      fitHardware(scene, file === "fw-lite");
      scene.updateMatrixWorld(true);
      const found = new Set(),
        hubs = new Set(),
        details = {};
      scene.traverse((mesh) => {
        if (!mesh.isMesh) return;
        const original = mesh.geometry.index.array;
        tagJoints(mesh);
        const g = mesh.geometry,
          j = g.attributes.joint.array,
          indices = g.index.array;
        if (
          [
            "Red",
            "White",
            "Yellow",
            "Blue",
            "Wheel_Lock_V4",
            "PanelMetal",
          ].includes(mesh.material.name)
        )
          details[mesh.material.name] = countDetails(original, g);
        if (mesh.material.name === "Wheel_Lock_V4")
          assert.ok(j.every((id) => id === JOINT.wheel));
        if (mesh.material.name === "PanelMetal")
          assert.ok(j.every((id) => id === JOINT.fixed));
        for (let i = 0; i < indices.length; i += 3) {
          const id = j[indices[i]];
          if (id !== j[indices[i + 1]] || id !== j[indices[i + 2]])
            assert.fail("split triangle in " + mesh.material.name);
          found.add(id);
          if (mesh.material.name === "Rubber_V4") {
            assert.equal(id, JOINT.wheel);
            hubs.add(
              Math.sign(g.attributes.position.getX(indices[i])) +
                ":" +
                Math.sign(g.attributes.position.getZ(indices[i])),
            );
          }
        }
        g.dispose();
        mesh.material.dispose();
      });
      assert.equal(hubs.size, 4);
      assert.deepEqual(found, new Set(Object.values(JOINT)));
      assert.deepEqual(details, {
        Red: { fixed: 25, steering: 2 }, // 20 LEDs, two belts, three numbers
        White: { fixed: 3, steering: 0 }, // number outlines
        Yellow: { fixed: 2, steering: 2 }, // nose and intake
        Blue: { fixed: 0, steering: 2 },
        Wheel_Lock_V4: { fixed: 4, steering: 0 },
        PanelMetal: { fixed: 10, steering: 0 },
      });
    },
  );
