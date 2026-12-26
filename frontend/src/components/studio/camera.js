export const angles = [
  { name: "Grid", yaw: -0.725, pitch: 0.39 },
  { name: "Side", yaw: 0, pitch: 0.082 },
  { name: "Overhead", yaw: 0, pitch: 1.57 },
  { name: "Nose", yaw: -Math.PI / 2, pitch: 0.17 },
];

export function nearestAngle(from, to) {
  return from + Math.atan2(Math.sin(to - from), Math.cos(to - from));
}

export function stepPose(current, target, elapsed, instant = false) {
  if (instant) return { yaw: target.yaw, pitch: target.pitch };
  const t = 1 - Math.exp(-elapsed / 88);
  const next = {};
  for (const key of ["yaw", "pitch"]) {
    const difference = target[key] - current[key];
    next[key] =
      Math.abs(difference) < 0.0008
        ? target[key]
        : current[key] + difference * t;
  }
  return next;
}
