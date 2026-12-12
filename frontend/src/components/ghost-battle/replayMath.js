// All input timestamps are elapsed seconds on the driver's own measured lap.
function interval(points, time) {
  let lo = 0;
  let hi = points.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >>> 1;
    if (points[mid].t <= time) lo = mid;
    else hi = mid;
  }
  return lo;
}

// A stopped feed is not a stationary car. Preserve exact endpoint samples,
// but never interpolate a race car across an outage or outside its stint.
export function hasFix(points, time) {
  if (!points?.length || !(time >= points[0].t && time <= points.at(-1).t))
    return false;
  const i = interval(points, time);
  const a = points[i],
    b = points[i + 1];
  return time === a.t || (b && (time === b.t || b.t - a.t <= 3));
}

export function sampleAtTime(samples, seconds) {
  if (!samples?.length || !Number.isFinite(seconds)) return null;
  const i = samples.length === 1 ? 0 : interval(samples, seconds);
  const a = samples[i],
    b = samples[i + 1] || a;
  const span = b.t - a.t;
  const alpha = span > 0 ? Math.min(1, Math.max(0, (seconds - a.t) / span)) : 0;
  const at = alpha >= 1 ? b : a;
  // Channel coverage is independent of whether the last recorded position can still be drawn.
  const measured =
    seconds >= samples[0].t &&
    seconds <= samples.at(-1).t &&
    (span <= 3 || seconds === a.t || seconds === b.t);
  const result = { t: seconds, measured };
  for (const channel of ["x", "y", "z", "s", "th", "d", "rpm"]) {
    if (!measured) result[channel] = null;
    else if (alpha === 0 || alpha === 1)
      result[channel] = Number.isFinite(at[channel]) ? at[channel] : null;
    else
      result[channel] =
        Number.isFinite(a[channel]) && Number.isFinite(b[channel])
          ? a[channel] + (b[channel] - a[channel]) * alpha
          : null;
  }
  for (const channel of ["g", "br", "drs"])
    result[channel] = measured ? (at[channel] ?? null) : null;
  const start = alpha === 0 && i > 0 ? samples[i - 1] : a;
  const end = alpha === 0 && i > 0 ? a : b;
  result.accel =
    measured &&
    end.t - start.t <= 3 &&
    end.t > start.t &&
    Number.isFinite(start.s) &&
    Number.isFinite(end.s)
      ? (end.s - start.s) / (3.6 * (end.t - start.t))
      : null;
  return result;
}

function slope(a, b, axis) {
  return (b[axis] - a[axis]) / (b.t - a.t);
}

// A monotone cubic on each axis passes through measured positions without
// rounding a hairpin outside the interval's observed coordinate range.
function tangent(prev, point, next, axis) {
  if (!prev) return slope(point, next, axis);
  if (!next) return slope(prev, point, axis);
  const left = slope(prev, point, axis),
    right = slope(point, next, axis);
  if (left * right <= 0) return 0;
  const before = point.t - prev.t,
    after = next.t - point.t;
  const w1 = 2 * after + before,
    w2 = after + 2 * before;
  return (w1 + w2) / (w1 / left + w2 / right);
}

export function prepareMotion(samples = [], cars) {
  const points = [];
  for (const sample of samples) {
    const { t, x, y, z } = sample;
    const car = cars?.length ? sampleAtTime(cars, t) : sample;
    const s = car?.s;
    if (![t, x, y, z].every(Number.isFinite)) continue;
    const prev = points.at(-1);
    if (prev && t <= prev.t) continue;
    // Merged car feeds can forward-fill the same GPS fix while speed is still high.
    // Keep the time of its first observation. Genuine stationary samples remain.
    if (
      prev &&
      s > 5 &&
      prev.s > 5 &&
      x === prev.x &&
      y === prev.y &&
      z === -prev.z
    )
      continue;
    points.push({ t, x, y, z: -z, s, d: car?.d });
  }
  if (points.length < 2) return [];
  points.forEach((p, i) => {
    const prev = p.t - points[i - 1]?.t <= 3 ? points[i - 1] : null,
      next = points[i + 1]?.t - p.t <= 3 ? points[i + 1] : null;
    for (const axis of ["x", "y", "z"])
      p["v" + axis] = prev || next ? tangent(prev, p, next, axis) : 0;
    // Stable heading also at a measured stationary fix.
    p.yaw = Math.atan2(
      (next || p).x - (prev || p).x,
      (next || p).z - (prev || p).z,
    );
    if (prev && (next || p).z === prev.z && (next || p).x === prev.x)
      p.yaw = prev.yaw;
  });
  return points;
}

export function poseAtTime(points, seconds, out = {}) {
  if (!points.length) return null;
  const i = interval(points, seconds);
  const a = points[i],
    b = points[i + 1];
  const dt = b.t - a.t;
  const u = Math.max(0, Math.min(1, (seconds - a.t) / dt));
  const u2 = u * u,
    u3 = u2 * u;
  for (const axis of ["x", "y", "z"]) {
    const v = "v" + axis;
    out[axis] =
      (2 * u3 - 3 * u2 + 1) * a[axis] +
      (u3 - 2 * u2 + u) * dt * a[v] +
      (-2 * u3 + 3 * u2) * b[axis] +
      (u3 - u2) * dt * b[v];
    out[v] =
      ((6 * u2 - 6 * u) * (a[axis] - b[axis])) / dt +
      (3 * u2 - 4 * u + 1) * a[v] +
      (3 * u2 - 2 * u) * b[v];
  }
  const planar = Math.hypot(out.vx, out.vz);
  out.yaw =
    planar > 0.0001 ? Math.atan2(out.vx, out.vz) : u < 0.5 ? a.yaw : b.yaw;
  out.pitch = planar > 0.0001 ? -Math.atan2(out.vy, planar) : 0;
  out.distance =
    Number.isFinite(a.d) && Number.isFinite(b.d) ? a.d + (b.d - a.d) * u : null;
  return out;
}
