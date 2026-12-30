import {
  BufferAttribute,
  BufferGeometry,
  Color,
  Group,
  Matrix3,
  Mesh,
  Vector3,
  Vector4,
} from "three";
import { loadChassis, footprint } from "../studio/chassis.js";
import { tagJoints } from "../studio/articulation.js";
import { fitHardware } from "../studio/hardware.js";
import { finish, paintMaterial, stencil } from "../studio/finish.js";
import { compoundColors } from "./replayCars.js";
import { teamLivery } from "./teamLivery.js";
import { replayHelmet } from "./replayHelmet.js";
import { cockpitHands } from "./cockpitHands.js";
import { wheelDisplay } from "../studio/wheelDisplay.js";

// The GLB uses quantised attributes and a different transform per part.
// Decode once to chassis metres, grouping meshes by finish. Every entrant
// then references the same buffers, including all four moving uprights.
function batch(parts) {
  let count = 0,
    size = 0;
  for (const { geometry } of parts) {
    count += geometry.attributes.position.count;
    size += geometry.index.count;
  }
  const pos = new Float32Array(count * 3);
  const normals = new Int8Array(count * 3);
  const light = new Uint8Array(count);
  const joints = new Uint8Array(count);
  const indices = count > 65535 ? new Uint32Array(size) : new Uint16Array(size);
  const v = new Vector3(),
    transform = new Matrix3();
  let vertex = 0,
    index = 0;
  for (const { geometry, matrixWorld } of parts) {
    const { position, color, normal, joint } = geometry.attributes;
    transform.getNormalMatrix(matrixWorld);
    for (let i = 0; i < position.count; i++) {
      const offset = (i + vertex) * 3;
      v.fromBufferAttribute(position, i)
        .applyMatrix4(matrixWorld)
        .toArray(pos, offset);
      v.fromBufferAttribute(normal, i)
        .applyNormalMatrix(transform)
        .multiplyScalar(127)
        .round()
        .toArray(normals, offset);
      light[vertex + i] = Math.round((color ? color.getX(i) : 1) * 255);
    }
    joints.set(joint.array, vertex);
    for (const i of geometry.index.array) indices[index++] = vertex + i;
    vertex += position.count;
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(pos, 3));
  geometry.setAttribute("normal", new BufferAttribute(normals, 3, true));
  // The studio shader reads only the red channel of its baked occlusion.
  geometry.setAttribute("color", new BufferAttribute(light, 1, true));
  geometry.setAttribute("joint", new BufferAttribute(joints, 1));
  geometry.setIndex(new BufferAttribute(indices, 1));
  geometry.computeBoundingSphere();
  geometry.boundingSphere.radius += 0.2; // Allow for steering at full lock.
  return geometry;
}

export function prepareBatches(car, lite) {
  const parts = new Map();
  fitHardware(car, lite);
  car.updateMatrixWorld(true);
  car.traverse((mesh) => {
    if (!mesh.isMesh || mesh.material.name === "White") return;
    tagJoints(mesh, false);
    if (!mesh.geometry.index.count) return;
    const name = mesh.material.name;
    // Only sidewall printing follows the compound. Brake calipers and
    // cockpit switches keep their original colour through a pit stop.
    // The bare "Rubber" material belongs to the rear suspension boots,
    // separate from the rolling Rubber_V4 and Rubber_Detail_V4 surfaces.
    const type =
      name === "Rubber"
        ? "CARBON"
        : /Caliper|Gold/.test(name)
          ? "RED"
          : finish(name);
    if (!parts.has(type)) parts.set(type, []);
    parts.get(type).push(mesh);
  });
  return Array.from(parts, ([type, meshes]) => [type, batch(meshes)]);
}

export async function loadReplayChassis(lite, signal) {
  const car = await loadChassis(lite, signal);
  try {
    const batches = prepareBatches(car, lite);
    const contact = footprint();
    return {
      batches,
      contact,
      lite,
      dispose() {
        for (const [, geometry] of batches) geometry.dispose();
        contact.geometry.dispose();
        contact.material.map.dispose();
        contact.material.dispose();
      },
    };
  } finally {
    car.traverse((mesh) => {
      mesh.geometry?.dispose();
      mesh.material?.dispose();
    });
  }
}

export function replayCar(chassis, driver) {
  const { code, number, team_name, team_color } = driver;
  const livery = teamLivery(team_name, team_color);
  const lettering = stencil(livery.label, { code, number, lite: chassis.lite });
  const uniforms = {
    lettering: { value: lettering },
    instruments: { value: null },
    paint: { value: new Color(livery.paint) },
    red: { value: new Color(livery.accent) },
    trim: { value: new Color(livery.trim) },
    sweep: { value: livery.sweep },
    pattern: { value: livery.pattern },
    works: { value: Number(livery.works) },
    compound: { value: new Color() },
    actuation: { value: new Vector4(0, 0, 0, 0) },
    garage: { value: 1 },
    preview: { value: 0 },
    dark: { value: 0 },
    replayFade: { value: 1 },
  };
  const model = new Group();
  model.name = ["RB22", livery.label, code, number != null ? "#" + number : ""]
    .join(" ")
    .trim();
  model.rotation.y = Math.PI / 2; // Studio -X becomes replay +Z.
  for (const [type, geometry] of chassis.batches) {
    const part = new Mesh(geometry, paintMaterial(type, uniforms));
    part.name = type;
    part.material.forceSinglePass = true;
    model.add(part);
  }
  const helmet = replayHelmet(driver);
  const ground = chassis.contact.clone();
  ground.material = chassis.contact.material.clone();
  ground.raycast = () => {};
  model.add(helmet, ground);
  let lastTyre, display, hands;
  function leaveCockpit() {
    hands?.dispose();
    display?.texture.dispose();
    hands = display = undefined;
    uniforms.instruments.value = null;
  }
  model.userData.drive = (angle, lock, compound, opacity, light, reading) => {
    helmet.visible = !reading;
    if (reading) {
      // Only the active cockpit needs a hand rig and instrument texture.
      if (!hands) {
        hands = cockpitHands(livery, driver, chassis.lite);
        model.add(hands.root);
      }
      hands.steer(lock);
      display ??= wheelDisplay();
      display.update({ lock, reading });
      uniforms.instruments.value = display.texture;
    } else if (hands) leaveCockpit();
    uniforms.actuation.value.set(angle % (2 * Math.PI), lock, 0, 0);
    uniforms.replayFade.value = opacity;
    uniforms.dark.value = light === "night" ? 1 : light === "dusk" ? 0.5 : 0;
    const tyre = compound || "";
    if (lastTyre !== tyre) {
      uniforms.compound.value.set(
        compoundColors[tyre.toUpperCase()] || "#818487",
      );
      lastTyre = tyre;
    }
  };
  model.userData.release = () => {
    leaveCockpit();
    lettering.dispose();
    helmet.geometry.dispose();
    for (const child of model.children) child.material.dispose();
  };
  return model;
}
