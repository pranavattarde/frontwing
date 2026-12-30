import { carRows, distanceClock } from "./traceMetrics.js";
import { sampleAtTime } from "./replayMath.js";

const finite = Number.isFinite;
const on = (p) => p?.br === true || p?.br === 1;
const off = (p) => p?.br === false || p?.br === 0;

// Use observed off/on and on/off transitions, never infer braking from a
// speed dip. These are paired braking zones, not official circuit turn IDs.
function braking(rows) {
  if (
    !rows.every(
      (p, i) =>
        finite(p.d) &&
        finite(p.t) &&
        (!i || (p.t > rows[i - 1].t && p.d >= rows[i - 1].d)),
    )
  )
    return [];
  const stops = [];
  for (let i = 1; i < rows.length; i++) {
    const entry = rows[i],
      prev = rows[i - 1];
    if (!off(prev) || !on(entry) || entry.t - prev.t > 1) continue;
    let j = i + 1;
    while (on(rows[j])) j++;
    const end = rows[j];
    if (!off(end) || end.d - entry.d > 350) continue;
    const low = Math.min(
      ...rows.slice(i, j + 1).map((p) => (finite(p.s) ? p.s : Infinity)),
    );
    if (entry.s - low >= 18) stops.push({ brake: entry.d, release: end.d });
    i = j;
  }
  return stops;
}

// Match one-to-one even in chicanes. Swapping focus preserves the shared
// window and simply reverses the sign of the time gained.
function closest(zone, candidates) {
  let best,
    score = Infinity;
  for (const other of candidates) {
    const start = Math.abs(other.brake - zone.brake);
    const end = Math.abs(other.release - zone.release);
    if (
      start > 65 ||
      end > 75 ||
      start + end >= score ||
      Math.min(zone.release, other.release) <= Math.max(zone.brake, other.brake)
    )
      continue;
    score = start + end;
    best = other;
  }
  return best;
}

function measure(rows, { brake, release }, from, to) {
  const start = distanceClock(rows, from),
    end = distanceClock(rows, to);
  if (!finite(start) || !finite(end) || end <= start) return null;
  const entry = sampleAtTime(rows, start)?.s,
    exit = sampleAtTime(rows, end)?.s;
  if (!finite(entry) || !finite(exit)) return null;
  let min = Infinity,
    minimumAt,
    throttle = null,
    previous;
  const trace = [[from, entry]];
  for (const p of rows) {
    if (p.d < from) {
      previous = p;
      continue;
    }
    if (
      previous &&
      previous.d < to &&
      ((p.t - previous.t > 1 && p.d > from) || p.d === previous.d)
    )
      return null;
    if (p.d > to) break;
    if (!finite(p.s) || p.s < 0) return null;
    if (p.d > from && p.d < to) trace.push([p.d, p.s]);
    if (p.s < min) {
      min = p.s;
      minimumAt = p.d;
    }
    if (
      p.d >= release &&
      throttle === null &&
      off(p) &&
      finite(previous?.th) &&
      previous.th < 90 &&
      finite(p.th) &&
      p.th >= 90
    )
      throttle = p.d;
    previous = p;
  }
  trace.push([to, exit]);
  if (!finite(min)) return null;
  return {
    start,
    end,
    brake,
    release,
    entry,
    exit,
    min,
    minimumAt,
    throttle,
    duration: end - start,
    trace,
  };
}

export function cornerDNA(first, second) {
  if (
    !first ||
    !second ||
    first.segment ||
    second.segment ||
    first.code === second.code
  )
    return [];
  const a = carRows(first),
    b = carRows(second);
  const left = braking(a),
    right = braking(b);
  if (!left.length || !right.length) return [];
  const zones = [];
  const offset = first.start_offset_s || 0;
  const distanceMode = Boolean(first.timeAtDistance);
  for (const l of left) {
    const r = closest(l, right);
    if (!r || closest(r, left) !== l) continue;
    const entry = Math.min(l.brake, r.brake),
      release = Math.max(l.release, r.release);
    const prev = Math.max(
      left[left.indexOf(l) - 1]?.release ?? -Infinity,
      right[right.indexOf(r) - 1]?.release ?? -Infinity,
    );
    const next = Math.min(
      left[left.indexOf(l) + 1]?.brake ?? Infinity,
      right[right.indexOf(r) + 1]?.brake ?? Infinity,
    );
    const from = Math.max(a[0].d, b[0].d, entry - 35, (prev + entry) / 2);
    const to = Math.min(
      a.at(-1).d,
      b.at(-1).d,
      release + 100,
      (next + release) / 2,
    );
    if (from >= entry || to <= release || to - from < 55) continue;
    const x = measure(a, l, from, to),
      y = measure(b, r, from, to);
    if (!x || !y) continue;
    zones.push({
      id: from + ":" + to,
      from,
      to,
      position: l.brake,
      start: distanceMode ? from : x.start + offset,
      end: distanceMode ? to : x.end + offset,
      first: x,
      second: y,
      delta: x.duration - y.duration,
    });
  }
  return zones;
}

export function cornerAt(zones, current) {
  return zones.find((z) => z.end > current) ?? zones.at(-1);
}
