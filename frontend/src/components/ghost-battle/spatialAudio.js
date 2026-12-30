import { activeAt, elapsed } from "./replayDirection.js";
import { hasFix, poseAtTime, sampleAtTime } from "./replayMath.js";

const range = 85;
const speedOfSound = 343;

// In the cockpit the car is looking along +Z. Its right ear is toward -X.
// Project measured velocities onto the line of sight, independent of playback
// rate and previous frames, so a scrub is never interpreted as acceleration.
export function spatialCue(listener, source, scale, listenerKph, sourceKph) {
  const x = (source.x - listener.x) / scale;
  const y = (source.y - listener.y) / scale;
  const z = (source.z - listener.z) / scale;
  const metres = Math.hypot(x, y, z);
  if (!(metres < range)) return null;
  // Avoid pan flips and pitch spikes where two comparison ghosts coincide.
  const span = Math.max(2, metres);
  const forward = (yaw) => (x * Math.sin(yaw) + z * Math.cos(yaw)) / span;
  const ahead = forward(listener.yaw);
  const pan = (z * Math.sin(listener.yaw) - x * Math.cos(listener.yaw)) / span;
  const ratio =
    Number.isFinite(listenerKph) && Number.isFinite(sourceKph)
      ? (speedOfSound + (listenerKph * ahead) / 3.6) /
        (speedOfSound + (sourceKph * forward(source.yaw)) / 3.6)
      : 1;
  return {
    metres,
    pan,
    doppler: Math.min(1.12, Math.max(0.88, ratio)),
    level: (1 - metres / range) / (1 + metres / 11),
    // A car behind the driver's helmet sounds less bright.
    brightness: (0.83 + 0.17 * ahead) / (1 + metres / 44),
  };
}

// Sample only nearby cars and keep just two. Incumbents get a small bias to
// avoid swapping voices on every position fix in a pack.
export function nearbyEngines(field, code, listener, kph, clock, scale, slots) {
  const pose = {};
  const nearby = [];
  for (const motion of field) {
    const { driver, points } = motion;
    if (driver.code === code) continue;
    const time = elapsed(motion, clock);
    if (!activeAt(motion, time) || !hasFix(points, time)) continue;
    poseAtTime(points, time, pose);
    if (Math.hypot(pose.x - listener.x, pose.z - listener.z) >= range * scale)
      continue;
    const data = driver.car_samples?.length
      ? driver.car_samples
      : driver.telemetry;
    const reading = sampleAtTime(data, time);
    if (!reading?.measured || !(reading.rpm > 0 && reading.rpm <= 25000))
      continue;
    const cue = spatialCue(listener, pose, scale, kph, reading.s);
    if (!cue) continue;
    const priority =
      cue.metres * (slots.some((s) => s.code === driver.code) ? 0.88 : 1);
    nearby.push({ driver, reading, cue, priority });
  }
  return nearby.sort((a, b) => a.priority - b.priority).slice(0, slots.length);
}
