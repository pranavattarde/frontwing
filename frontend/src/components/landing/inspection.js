import { mix } from "./sequence.js";
import { STEERING_HEIGHT } from "../studio/articulation.js";

// Yaw, pitch, centre, padded projected dimensions and steering lift.
// The wheel rises out of the cockpit for the close-up.
const views = {
  wheels: [-0.64, 0.205, -1.7, 0.375, 0.81, 1.08, 1.04, 0],
  steering: [1.45, 0.12, -1, STEERING_HEIGHT, 0, 0.44, 0.365, 1],
  front: [-1.26, 0.485, -2.57, 0.22, 0, 2.34, 0.97, 0],
  rear: [1.32, 0.33, 2.15, 0.827, 0, 1.53, 0.83, 0],
};

export function inspectionShot() {
  let blend = 0;
  const target = [...views.wheels];
  return (s, part, ease, amount, mobile, turn) => {
    const goal = part ? amount : 0;
    const previous = blend;
    blend = ease(blend, goal, 105);
    if (!blend) return false;
    let moving = blend !== goal;
    if (part) {
      const pose = views[part];
      for (let i = 0; i < pose.length; i++) {
        target[i] = previous ? ease(target[i], pose[i], 88) : pose[i];
        moving ||= target[i] !== pose[i];
      }
    }
    const [yaw, pitch, x, y, z, width, height, lift] = target;
    s.yaw = mix(s.yaw, yaw + turn, blend);
    s.pitch = mix(s.pitch, pitch, blend);
    s.bank = mix(s.bank, -0.012, blend);
    s.x = mix(s.x, 0.5, blend);
    s.y = mix(s.y, 0.47, blend);
    s.w = mix(s.w, mobile ? 0.92 : 0.78, blend);
    s.h = mix(s.h, 0.5, blend);
    // Raise and frame the same steering assembly the shader rotates.
    s.lift = mix(s.lift, lift, blend);
    // Extra vertical room when the wing is turned diagonally across the frame.
    const room = Math.max(0, Math.abs(Math.cos(yaw + turn)) - 0.31);
    s.detail = {
      x,
      y: y + 1.7 * s.lift,
      z,
      width,
      blend,
      height: part === "front" ? height + room * 0.55 : height,
    };
    return moving;
  };
}

// Move the lens centre instead of rotating the car away from its chosen
// viewing angle. Raycaster uses the inverse of this exact projection.
export function frameCar(camera, shot, point, bounds, hover) {
  const { left, right, top, bottom } = bounds;
  const { w, h, detail } = shot;
  const close = detail?.blend ?? shot.cockpit;
  const full =
    Math.max((right - left) / camera.aspect / w, (top - bottom) / h) * 0.5;
  if (detail) point.set(detail.x, detail.y, detail.z);
  else point.set(-1, STEERING_HEIGHT + shot.lift * 1.7, 0);
  point.applyMatrix4(camera.matrixWorldInverse);
  const focus =
    Math.max(
      (detail?.width ?? 0.39) / camera.aspect / w,
      (detail?.height ?? 0.235) / h,
    ) /
    (-2 * point.z);
  const scale = (full * Math.pow(focus / full, close)) / (1 + 0.036 * hover);
  camera.fov = (360 / Math.PI) * Math.atan(scale);
  camera.updateProjectionMatrix();
  camera.projectionMatrix.elements[8] =
    mix((left + right) / 2, -point.x / point.z, close) /
      (scale * camera.aspect) +
    1 -
    2 * shot.x;
  camera.projectionMatrix.elements[9] =
    mix((top + bottom) / 2, -point.y / point.z, close) / scale + 2 * shot.y - 1;
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
}
