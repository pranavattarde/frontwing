import { activeAt, elapsed } from "./replayDirection.js";
import { hasFix, poseAtTime, sampleAtTime } from "./replayMath.js";

// A time-independent point set tiles around every camera, including mirrors.
// Duplicate the base position so each line has a bright head and a faint tip.
export function rainSeeds(count) {
  const positions = new Float32Array(count * 6);
  const lengths = new Float32Array(count * 2);
  let seed = 217;
  const random = () =>
    (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  for (let i = 0; i < count; i++) {
    for (let axis = 0; axis < 3; axis++) {
      const index = i * 6 + axis;
      positions[index] = positions[index + 3] = random();
    }
    lengths[i * 2 + 1] = 0.5 + 0.5 * random();
  }
  return { positions, lengths };
}

// Each emission is anchored at a past rear axle location. Reconstruct only a
// fraction of a second on demand, never integrate from the preceding frame.
export function createSprayField(mobile) {
  const cars = mobile ? 4 : 8;
  const bursts = mobile ? 9 : 15;
  const cadence = mobile ? 25 : 40;
  const origin = new Float32Array(cars * bursts * 4);
  const plume = new Float32Array(origin.length);
  const pose = {};
  const nearby = [];
  function fill(motions, models, clock, eye, scale) {
    nearby.length = 0;
    for (const motion of motions) {
      const car = models.get(motion.driver.code);
      if (!car?.visible) continue;
      const distance = car.position.distanceTo(eye) / scale;
      if (distance < 150) nearby.push({ motion, distance });
    }
    nearby.sort((a, b) => a.distance - b.distance);
    let count = 0;
    let active = 0;
    for (const { motion, distance } of nearby) {
      const { driver, points } = motion;
      const samples = driver.car_samples?.length
        ? driver.car_samples
        : driver.telemetry;
      const now = elapsed(motion, clock);
      if (
        !hasFix(points, now) ||
        !activeAt(motion, now) ||
        !(sampleAtTime(samples, now)?.s > 12)
      )
        continue;
      const before = count;
      // Keep per-driver noise stable as the nearest cars change order.
      const salt =
        driver.code.charCodeAt(0) * 37 + (driver.code.charCodeAt(1) || 0);
      for (let i = 0; i < bursts; i++) {
        const tick = Math.floor(now * cadence) - i;
        const time = tick / cadence;
        if (!hasFix(points, time) || !activeAt(motion, time)) break;
        const reading = sampleAtTime(samples, time);
        if (!reading?.measured || !(reading.s > 12)) break;
        poseAtTime(points, time, pose);
        const offset = count++ * 4;
        origin[offset] = pose.x;
        origin[offset + 1] = pose.y;
        origin[offset + 2] = pose.z;
        origin[offset + 3] = pose.yaw;
        plume[offset] = now - time;
        plume[offset + 1] = reading.s / 3.6;
        plume[offset + 2] = tick + salt;
        plume[offset + 3] = 1 - (distance / 150) ** 2;
      }
      if (count > before && ++active === cars) break;
    }
    return count;
  }
  return { origin, plume, fill };
}
