import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { Mesh, MeshBasicMaterial, PlaneGeometry, Vector3 } from "three";
import { prepareBatches, replayCar } from "./replayChassis.js";
import { teamLivery } from "./teamLivery.js";
import {
  JOINT,
  STEERING_HEIGHT,
  STEERING_RATIO,
} from "../studio/articulation.js";
import { cockpitHands } from "./cockpitHands.js";

test("constructor liveries agree with the garage and handle historical team labels", () => {
  const names = [
    "Red Bull Racing",
    "Racing Bulls",
    "McLaren",
    "Mercedes",
    "Scuderia Ferrari",
    "Audi",
    "Aston Martin",
    "Cadillac F1 Team",
    "Williams",
    "Haas F1 Team",
    "Alpine F1 Team",
  ];
  assert.equal(
    new Set(names.map((name) => teamLivery(name).paint)).size,
    names.length,
  );
  assert.equal(
    teamLivery("RB F1 Team").paint,
    teamLivery("Racing Bulls").paint,
  );
  assert.equal(teamLivery("Racing Bulls").works, false);
  assert.equal(teamLivery("Red Bull Racing").works, true);
  assert.equal(
    teamLivery("McLaren Formula 1 Team", "FF8000").accent,
    "#FF8000",
  );
  assert.equal(teamLivery("Other", "123abc").paint, "#123abc");
});

for (const lite of [true, false]) {
  const file = lite ? "fw-lite.glb" : "fw.glb";
  test(
    file + " keeps both cuffs on the wheel through turns and replay seeks",
    () => {
      const rig = cockpitHands(
        teamLivery("Ferrari"),
        { code: "LEC", number: 16 },
        lite,
        null,
      );
      const axis = new Vector3(1, 0, 0);
      const pivot = new Vector3(0, STEERING_HEIGHT, 0);
      const position = (mesh, index) =>
        mesh.localToWorld(
          new Vector3().fromBufferAttribute(
            mesh.geometry.attributes.position,
            index,
          ),
        );
      for (const side of ["Left", "Right"]) {
        const glove = rig.root.getObjectByName(side + " glove");
        const sleeve = rig.root.getObjectByName(side + " sleeve");
        const wrist = sleeve.geometry.attributes.position.count - 1;
        const elbow = position(sleeve, 0);
        const rest = [position(glove, 0), position(sleeve, wrist)];
        assert.equal(Math.sign(rest[0].z), side === "Left" ? 1 : -1);
        for (const lock of [0.17, -0.17, 0.43, -0.43, 0]) {
          rig.steer(lock);
          const rotated = (point) =>
            point
              .clone()
              .sub(pivot)
              .applyAxisAngle(axis, lock * STEERING_RATIO)
              .add(pivot);
          assert.ok(position(glove, 0).distanceTo(rotated(rest[0])) < 1e-6);
          assert.ok(
            position(sleeve, wrist).distanceTo(rotated(rest[1])) < 1e-6,
          );
          assert.deepEqual(position(sleeve, 0), elbow);
          assert.ok(
            sleeve.geometry.attributes.normal.array.every(Number.isFinite),
          );
        }
      }
      let disposed = 0;
      for (const mesh of rig.root.children)
        mesh.geometry.addEventListener("dispose", () => disposed++);
      rig.root.children[0].material.addEventListener(
        "dispose",
        () => disposed++,
      );
      rig.dispose();
      assert.equal(disposed, 5);
    },
  );
  test(
    file +
      " retains four hubs, separate steering and per-driver uniforms with shared buffers",
    async (t) => {
      const data = readFileSync(
        new URL("../../../public/studio/" + file, import.meta.url),
      );
      const { scene } = await new GLTFLoader()
        .setMeshoptDecoder(MeshoptDecoder)
        .parseAsync(
          data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
          "",
        );
      const batches = prepareBatches(scene, lite);
      const contact = new Mesh(new PlaneGeometry(), new MeshBasicMaterial());
      const car = { batches, contact, lite };
      const parts = new Map(batches);
      assert.ok(parts.size <= 10);
      assert.ok(!parts.has("WHITE"));
      const wheels = new Set();
      const { position, joint } = parts.get("TYRE").attributes;
      for (const i of parts.get("TYRE").index.array) {
        assert.equal(joint.getX(i), JOINT.wheel);
        wheels.add(
          [Math.sign(position.getX(i)), Math.sign(position.getZ(i))].join(":"),
        );
      }
      assert.equal(wheels.size, 4);
      assert.ok(
        parts.get("CARBON").attributes.joint.array.includes(JOINT.steering),
      );

      const text = [];
      globalThis.document = {
        createElement: () => ({
          getContext: () => ({
            scale() {},
            translate() {},
            save() {},
            restore() {},
            stroke() {},
            beginPath() {},
            closePath() {},
            setLineDash() {},
            lineTo() {},
            arc() {},
            fill() {},
            fillRect() {},
            strokeText() {},
            fillText(value) {
              text.push(value);
            },
          }),
        }),
      };
      t.after(() => {
        delete globalThis.document;
      });
      const a = replayCar(car, {
        code: "AAA",
        number: 16,
        team_name: "Ferrari",
      });
      const b = replayCar(car, {
        code: "BBB",
        number: 63,
        team_name: "Mercedes",
      });
      const unknown = replayCar(car, { code: "CCC" });
      assert.deepEqual(text, [
        "FERRARI",
        16,
        "AAA  16",
        "MERCEDES",
        63,
        "BBB  63",
        "FRONTWING",
        "CCC",
        "CCC",
      ]);
      assert.ok(new Vector3(-1, 0, 0).applyQuaternion(a.quaternion).z > 0.999);
      const mesh = a.getObjectByName("PAINTED");
      assert.equal(mesh.geometry, b.getObjectByName("PAINTED").geometry);
      const u = mesh.material.uniforms;
      assert.equal(u, a.getObjectByName("TYRE").material.uniforms);
      a.userData.drive(2, -0.14, "SOFT", 0.43, "night");
      b.userData.drive(7, 0.08, "HARD", 1, "day");
      const v = b.getObjectByName("TYRE").material.uniforms;
      assert.equal(u.actuation.value.x, 2);
      assert.equal(u.actuation.value.y, -0.14);
      assert.equal(v.actuation.value.y, 0.08);
      assert.equal(u.replayFade.value, 0.43);
      assert.equal(v.replayFade.value, 1);
      assert.notEqual(u.compound.value.getHex(), v.compound.value.getHex());
      a.userData.drive(2, -0.14, "HARD", 1, "night");
      assert.equal(u.compound.value.getHex(), v.compound.value.getHex());
      assert.equal(a.getObjectByName("Left glove"), undefined);
      const reading = { s: 136, g: 4, rpm: 10234.3 };
      a.userData.drive(2, -0.14, "HARD", 1, "night", reading);
      const hand = a.getObjectByName("Left glove");
      assert.equal(hand.rotation.x, u.actuation.value.y * STEERING_RATIO);
      assert.deepEqual(text.slice(9, 12), ["16", "FERRARI", "AAA"]);
      assert.equal(text.at(-1), "10234");
      assert.equal(b.getObjectByName("Left glove"), undefined);
      a.userData.drive(4, 0.25, "HARD", 1, "day", reading);
      assert.equal(hand, a.getObjectByName("Left glove"));
      assert.equal(hand.rotation.x, 0.25 * STEERING_RATIO);
      let textures = 0;
      for (const map of [hand.material.map, u.instruments.value])
        map.addEventListener("dispose", () => textures++);
      a.userData.drive(4, 0.25, "HARD", 1, "day");
      assert.equal(a.getObjectByName("Left glove"), undefined);
      assert.equal(u.instruments.value, null);
      assert.equal(textures, 2);
      let freed = 0;
      mesh.geometry.addEventListener("dispose", () => freed++);
      u.lettering.value.addEventListener("dispose", () => freed++);
      a.userData.release();
      assert.equal(
        freed,
        1,
        "remove only this driver's texture, keep shared geometry",
      );
      b.userData.release();
      unknown.userData.release();
      for (const [, geo] of batches) geo.dispose();
      assert.equal(freed, 2);
    },
  );
}
