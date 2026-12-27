import { Box3, Raycaster, Sphere, Vector3 } from "three";
import { nearestAngle } from "./camera.js";

// Pose, aim point and visible height of each close-up, in chassis coordinates.
const views = {
  wheels: [-0.46, 0.2, -1.7, 0.375, 0.81, 1.04],
  steering: [1.2, 0.7, -1.0, 0.63, 0, 0.44],
  front: [-1.13, 0.42, -2.55, 0.21, 0, 1.16],
  rear: [0.93, 0.31, 2.14, 0.84, 0, 0.92],
};

export function inspectionCamera() {
  const aim = new Vector3();
  let destination = null,
    from,
    current,
    elapsed = 0;
  return function frame(camera, state, delta, wide) {
    const key = state.inspect ? state.selected : null;
    if (key !== destination) {
      destination = key;
      from = current || wide;
      elapsed = 0;
    }
    if (!key && !from) {
      current = wide;
      return false;
    }
    const shot = key ? views[key] : wide;
    const [yaw, pitch, x, y, z, height] = shot;
    const goal = [yaw, pitch, x, y, z, height, shot[6] || 0, shot[7] || 0];
    if (from) {
      elapsed += delta;
      const t = state.quiet ? 1 : Math.min(1, elapsed / 530);
      const mix = t * t * (3 - 2 * t);
      goal[0] = nearestAngle(from[0], yaw);
      current = goal.map((v, i) => from[i] + mix * (v - from[i]));
      if (t === 1) from = null;
    } else current = goal;
    aim.set(current[2], current[3], current[4]);
    camera.position
      .setFromSphericalCoords(7.15, Math.PI / 2 - current[1], current[0])
      .add(aim);
    camera.lookAt(aim);
    camera.fov = (360 / Math.PI) * Math.atan(current[5] / 14.3);
    camera.updateMatrixWorld();
    camera.updateProjectionMatrix();
    camera.projectionMatrix.elements[8] = current[6];
    camera.projectionMatrix.elements[9] = current[7];
    return !!from;
  };
}

// Simple volumes keep picking independent of triangle density. Everything is
// tested against the actual off-axis camera, including during an orbit.
export function makePicker(camera) {
  const raycaster = new Raycaster(),
    hit = new Vector3();
  const targets = [];
  function box(name, x, y, z, w, h, d) {
    targets.push([
      name,
      new Box3().setFromCenterAndSize(
        new Vector3(x, y, z),
        new Vector3(w, h, d),
      ),
    ]);
  }
  box("front", -2.6, 0.2, 0, 0.96, 0.44, 1.9);
  box("rear", 2.13, 0.82, 0, 0.64, 0.51, 1.2);
  box("steering", -0.88, 0.755, 0, 0.72, 0.5, 0.62);
  // Stop the pointer from activating a far tyre through the sidepod.
  box(null, 0.22, 0.35, 0, 2.45, 0.54, 1.14);
  for (const x of [-1.7, 1.7])
    for (const side of [-1, 1]) {
      targets.push([
        "wheels",
        new Sphere(new Vector3(x, 0.375, side * (x < 0 ? 0.81 : 0.765)), 0.414),
      ]);
    }
  return (nx, ny) => {
    raycaster.setFromCamera({ x: nx, y: ny }, camera);
    const { ray } = raycaster;
    let best = Infinity,
      part = null;
    for (const [id, volume] of targets) {
      const contact = volume.isSphere
        ? ray.intersectSphere(volume, hit)
        : ray.intersectBox(volume, hit);
      if (!contact) continue;
      const distance = ray.origin.distanceToSquared(contact);
      if (distance < best) {
        part = id;
        best = distance;
      }
    }
    return part;
  };
}

export function bindPointer(host, controls, pick, signal) {
  let down;
  function identify(e) {
    const bounds = host.getBoundingClientRect();
    return pick(
      (2 * (e.clientX - bounds.left)) / bounds.width - 1,
      1 - (2 * (e.clientY - bounds.top)) / bounds.height,
    );
  }
  function over(part) {
    if (part) host.dataset.part = part;
    else delete host.dataset.part;
    controls.preview(part);
  }
  host.addEventListener(
    "pointerdown",
    (e) => {
      if (!e.isPrimary || e.button !== 0) return;
      down = { id: e.pointerId, x: e.clientX, y: e.clientY, part: identify(e) };
    },
    { signal },
  );
  host.addEventListener(
    "pointermove",
    (e) => {
      if (down && e.pointerId === down.id) {
        if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) {
          down.dragged = true;
          over(null);
          controls.wide();
          controls.roll();
        }
      } else if (e.pointerType === "mouse" && !e.buttons) over(identify(e));
    },
    { signal },
  );
  function release(e) {
    if (down?.id !== e.pointerId) return;
    if (
      e.type === "pointerup" &&
      down.part &&
      !down.dragged &&
      Math.hypot(e.clientX - down.x, e.clientY - down.y) <= 5
    )
      controls.toggle(down.part);
    down = null;
  }
  for (const type of ["pointerup", "lostpointercapture", "pointercancel"])
    host.addEventListener(type, release, { signal });
  host.addEventListener("pointerleave", () => over(null), { signal });
  host.addEventListener(
    "keydown",
    (e) => {
      if (e.key === "Escape" || e.key === "Home") controls.reset();
      if (e.key.startsWith("Arrow")) controls.wide();
    },
    { signal },
  );
  window.addEventListener(
    "blur",
    () => {
      down = null;
      over(null);
    },
    { signal },
  );
  signal.addEventListener(
    "abort",
    () => {
      delete host.dataset.part;
    },
    { once: true },
  );
}
