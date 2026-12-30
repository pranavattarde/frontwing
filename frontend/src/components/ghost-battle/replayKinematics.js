// Hub height and axle spacing in studio/articulation.js, in chassis metres.
const RADIUS = 0.375;
const WHEELBASE = 3.4;
const MAX_GAP = 3;

// Integrate on the car feed's own clock, which can be denser than GPS.
// Store phase at each sample so neither frame rate nor seeking changes it.
function wheelTravel(samples, scale, breaks) {
  const frames = [];
  let previous;
  let angle = 0;
  for (const p of samples) {
    if (!Number.isFinite(p.t) || (previous && p.t <= previous.t)) continue;
    let bias = 0;
    if (previous && p.t - previous.t <= MAX_GAP) {
      const dt = p.t - previous.t;
      const speeds = Number.isFinite(p.s) && Number.isFinite(previous.s);
      const sum = speeds ? Math.max(0, previous.s) + Math.max(0, p.s) : 0;
      const distance =
        Number.isFinite(previous.d) && Number.isFinite(p.d)
          ? p.d - previous.d
          : null;
      let metres = 0;
      if (distance > 0 && !(speeds && sum === 0)) metres = distance;
      else if (speeds) metres = (dt * sum) / 7.2;
      else if (!breaks.has(previous.t)) {
        // Position-only archive. Never infer travel from an outage.
        const chord = Math.hypot(
          p.x - previous.x,
          p.y - previous.y,
          p.z - previous.z,
        );
        if (Number.isFinite(chord)) metres = chord / scale;
      }
      angle += metres / RADIUS;
      // Integral of linearly varying speed, normalized to the recorded
      // distance at the next sample (including braking to a full stop).
      if (sum) bias = (Math.max(0, previous.s) - Math.max(0, p.s)) / sum;
    }
    frames.push({ t: p.t, angle, bias });
    previous = p;
  }
  return frames;
}

// Use a short baseline on each side of this driver's position. Consecutive
// fixes can be centimetres apart or noisy, especially at low speed.
function neighbour(points, index, direction, scale, breaks) {
  const p = points[index];
  let q = p;
  for (let i = index + direction; points[i]; i += direction) {
    const next = points[i];
    if (Math.abs(next.t - q.t) > MAX_GAP || breaks.has(Math.min(next.t, q.t)))
      break;
    q = next;
    if (
      Math.abs(q.t - p.t) >= 0.55 ||
      (Math.abs(q.t - p.t) >= 0.2 &&
        Math.hypot(q.x - p.x, q.z - p.z) >= 6 * scale)
    )
      break;
  }
  return q;
}

function steering(points, scale, breaks) {
  return points.map((p, index) => {
    const a = neighbour(points, index, -1, scale, breaks);
    const b = neighbour(points, index, 1, scale, breaks);
    const dx = p.x - a.x,
      dz = p.z - a.z;
    const ex = b.x - p.x,
      ez = b.z - p.z;
    const before = Math.hypot(dx, dz),
      after = Math.hypot(ex, ez);
    const chord = Math.hypot(dx + ex, dz + ez);
    if (p.s === 0 || Math.min(before, after, chord) < scale)
      return { t: p.t, lock: 0 };
    // Signed inverse circumradius in metres. In replay coordinates a
    // positive heading change turns +Z towards +X (the car's left).
    const curvature =
      (2 * scale * (dz * ex - dx * ez)) / (before * after * chord);
    const lock = Math.atan(WHEELBASE * curvature);
    return { t: p.t, lock: Math.max(-0.43, Math.min(0.43, lock)) };
  });
}

function prepareRoll(driver, points, scale, breaks) {
  const samples =
    driver.car_samples?.length > 1 ? driver.car_samples : driver.telemetry;
  // A race segment with missing speed still carries a zero-filled distance
  // accumulator. In that case the position fixes are the only travel data.
  const hasChannels = samples?.some(
    (p) => Number.isFinite(p.s) || (Number.isFinite(p.d) && p.d !== 0),
  );
  return wheelTravel(hasChannels ? samples : points, scale, breaks);
}

// Race windows overlap for two seconds on either side. Their distance
// accumulators start independently, so align phases on the shared clock
// boundary. Retain only two angles per driver/window after cache eviction.
// A direct jump into an unseen interval has no measured initial tyre phase.
export function alignRaceRoll(driver, scale, { start, end }, phases) {
  const breaks = new Set(driver.quality?.gaps?.map(([a]) => a));
  const roll = prepareRoll(driver, driver.telemetry, scale, breaks);
  const from = driver.code + ":" + start;
  const to = driver.code + ":" + end;
  const first = read(roll, start, "angle"),
    last = read(roll, end, "angle");
  const offset = phases.has(from)
    ? phases.get(from) - first
    : phases.has(to)
      ? phases.get(to) - last
      : 0;
  if (!phases.has(from)) phases.set(from, first + offset);
  if (!phases.has(to)) phases.set(to, last + offset);
  for (const frame of roll) frame.angle += offset;
  return roll;
}

export function prepareKinematics(driver, points, scale) {
  // The archive also flags rejected GPS jumps shorter than MAX_GAP.
  const breaks = new Set(driver.quality?.gaps?.map(([start]) => start));
  return {
    roll: driver.raceRoll ?? prepareRoll(driver, points, scale, breaks),
    steer: steering(points, scale, breaks),
  };
}

function read(frames, t, key) {
  if (!frames.length) return 0;
  let lo = 0,
    hi = frames.length - 1;
  if (t <= frames[lo].t) return frames[lo][key];
  if (t >= frames[hi].t) return frames[hi][key];
  while (hi - lo > 1) {
    const mid = (lo + hi) >>> 1;
    if (frames[mid].t <= t) lo = mid;
    else hi = mid;
  }
  const a = frames[lo],
    b = frames[hi];
  if (b.t - a.t > MAX_GAP) return a[key];
  const u = (t - a.t) / (b.t - a.t);
  const fraction = b.bias ? u + b.bias * u * (1 - u) : u;
  return a[key] + (b[key] - a[key]) * fraction;
}

export function wheelsAtTime(prepared, localSeconds, out = {}) {
  out.angle = read(prepared.roll, localSeconds, "angle");
  out.lock = read(prepared.steer, localSeconds, "lock");
  return out;
}

// Invert the same steering geometry as the car, in inverse metres.
export function curvatureAtTime(prepared, t) {
  return Math.tan(read(prepared.steer, t, "lock")) / WHEELBASE;
}
