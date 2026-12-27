import { hasFix, poseAtTime } from "./replayMath.js";

// A sampled position can put two meshes inside the same car footprint.
// Measure in the followed car's frame so side-by-side rivals stay solid.
export function carSeparation(position, target, scale) {
  const dx = (position.x - target.x) / scale;
  const dz = (position.z - target.z) / scale;
  const sin = Math.sin(target.yaw);
  const cos = Math.cos(target.yaw);
  return Math.max(
    Math.abs(dx * sin + dz * cos) / 5.8,
    Math.abs(dx * cos - dz * sin) / 2.3,
    Math.abs(position.y - target.y) / (1.5 * scale),
  );
}

export function elapsed(motion, clock) {
  const driver = motion.driver;
  return driver.timeAtDistance
    ? driver.timeAtDistance(clock)
    : clock - (driver.start_offset_s || 0);
}

export function activeAt(motion, local) {
  if (!motion?.points.length) return false;
  if (motion.driver.segment) {
    const { points, driver } = motion;
    if (driver.quality?.gaps?.some(([a, b]) => local > a && local < b))
      return false;
    if (local < points[0].t) return points[0].t - local <= 0.75;
    if (local > points.at(-1).t) return local - points.at(-1).t <= 0.75;
    return hasFix(points, local);
  }
  return local >= 0 && !(motion.race && local > motion.driver.lap_time_s);
}

// Find a close pair using the observed trajectories, ignoring stacked
// ghosts and nearby cars on another part of the course travelling backwards.
export function directedDriver(motions, clock, scale, focus) {
  const pack = [];
  for (const motion of motions) {
    const t = elapsed(motion, clock);
    if (!activeAt(motion, t) || !hasFix(motion.points, t)) continue;
    const p = poseAtTime(motion.points, t);
    if (Math.hypot(p.vx, p.vz) < 4 * scale) continue;
    pack.push({ ...p, code: motion.driver.code });
  }
  let best = 52;
  let code;
  for (const a of pack) {
    for (const b of pack) {
      if (a === b || Math.cos(a.yaw - b.yaw) < 0.72) continue;
      const dx = (b.x - a.x) / scale,
        dz = (b.z - a.z) / scale;
      const ahead = dx * Math.sin(a.yaw) + dz * Math.cos(a.yaw);
      const separation = Math.abs(dx * Math.cos(a.yaw) - dz * Math.sin(a.yaw));
      if (ahead < 0 || separation > 8 || Math.abs(b.y - a.y) > 3 * scale)
        continue;
      const gap = Math.hypot(dx, dz);
      if (gap < 1.8) continue;
      // Prefer a closing gap. Holding a recent shot has a small bias.
      const closing = (Math.hypot(a.vx, a.vz) - Math.hypot(b.vx, b.vz)) / scale;
      const score =
        gap +
        separation * 0.6 -
        Math.max(-5, Math.min(closing, 12)) -
        (a.code === focus ? 4 : 0);
      if (score < best) {
        best = score;
        code = a.code;
      }
    }
  }
  return code || (pack.some((p) => p.code === focus) ? focus : pack[0]?.code);
}
