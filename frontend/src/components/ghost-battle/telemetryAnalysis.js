import { sampleAtTime } from "./replayMath.js";

const finite = Number.isFinite;
export const metrics = [
  { key: "s", name: "Speed", unit: "km/h", minimum: 0 },
  { key: "th", name: "Throttle", unit: "%", minimum: 0, maximum: 100 },
  { key: "br", name: "Brake", unit: "", minimum: 0, maximum: 1, step: true },
  { key: "g", name: "Gear", unit: "", minimum: 0, step: true },
  { key: "accel", name: "Acceleration", unit: "m/s²", precision: 1 },
  { key: "rpm", name: "Engine", unit: "rpm", minimum: 0 },
  { key: "drs", name: "DRS code", unit: "", minimum: 0, step: true },
];

export function carRows(driver) {
  return (
    (driver.car_samples?.length ? driver.car_samples : driver.telemetry) || []
  );
}

export function distanceClock(rows, metres) {
  if (
    !finite(metres) ||
    !rows.length ||
    metres < rows[0].d ||
    metres > rows.at(-1).d
  )
    return null;
  let lo = 0,
    hi = rows.length - 1;
  while (hi - lo > 1) {
    const mid = (hi + lo) >>> 1;
    if (rows[mid].d < metres) lo = mid;
    else hi = mid;
  }
  const a = rows[lo],
    b = rows[hi];
  if (metres === a.d) return a.t;
  if (metres === b.d) return b.t;
  if (b.t - a.t > 3 || !(b.d > a.d)) return null;
  return a.t + ((b.t - a.t) * (metres - a.d)) / (b.d - a.d);
}

function continuous(rows) {
  return rows.every((p, i) => !i || p.t - rows[i - 1].t <= 3);
}
function zoneValues(rows, from, to) {
  const start = distanceClock(rows, from),
    end = distanceClock(rows, to);
  if (!finite(start) || !finite(end)) return null;
  const interval = rows.filter((p) => p.d >= from && p.d <= to);
  if (!interval.length || !continuous(interval)) return null;
  const braking = interval.filter((p) => p.br);
  const speeds = interval.map((p) => p.s).filter(finite);
  const entry = braking[0]?.d;
  return {
    duration: end - start,
    brake: entry,
    min: speeds.length ? Math.min(...speeds) : null,
    exit: sampleAtTime(rows, end)?.s,
  };
}

// Match the same distance windows on the two laps. A dip in speed alone
// isn't a reliable corner number, so expose the actual braking distance.
export function brakingZones(a, b, lo, hi) {
  const zones = [];
  let previousEnd = lo;
  for (let i = 1; i < a.length; i++) {
    const entry = a[i];
    if (!entry.br || a[i - 1].br || entry.d < previousEnd || !finite(entry.s))
      continue;
    let j = i + 1;
    while (j < a.length && a[j].br && a[j].d - entry.d < 300) j++;
    if (j >= a.length || a[j].br) continue;
    const release = a[j];
    const local = a.slice(i, j + 1);
    if (
      !continuous(local) ||
      entry.s - Math.min(...local.map((p) => p.s).filter(finite)) < 18
    )
      continue;
    const from = Math.max(lo, previousEnd, entry.d - 50),
      to = Math.min(hi, release.d + 90);
    if (to <= release.d || to - from < 55) continue;
    const first = zoneValues(a, from, to),
      second = zoneValues(b, from, to);
    if (!first || !second) continue;
    zones.push({
      from,
      to,
      position: entry.d,
      first,
      second,
      delta: first.duration - second.duration,
      brakeDistance: release.d - entry.d,
    });
    previousEnd = to;
  }
  return zones;
}

function availableDistance(rows) {
  return (
    rows.length > 1 &&
    rows.every((p, i) => finite(p.d) && (!i || p.d >= rows[i - 1].d)) &&
    rows.at(-1).d > rows[0].d
  );
}

// Comparison axes are deliberately distinct. Full race telemetry must
// compare the same instant rather than reset cars at each lap crossing.
export function analyse(first, second) {
  const a = carRows(first),
    b = carRows(second);
  if (a.length < 2 || b.length < 2) return null;
  const timed =
    first.segment ||
    second.segment ||
    !availableDistance(a) ||
    !availableDistance(b);
  const offsetA = first.start_offset_s || 0,
    offsetB = second.start_offset_s || 0;
  const lo = timed
    ? Math.max(a[0].t + offsetA, b[0].t + offsetB)
    : Math.max(a[0].d, b[0].d);
  const hi = timed
    ? Math.min(a.at(-1).t + offsetA, b.at(-1).t + offsetB)
    : Math.min(a.at(-1).d, b.at(-1).d);
  if (!(hi > lo)) return null;
  const toClock = (x) =>
    timed || first.timeAtDistance ? x : distanceClock(a, x) + offsetA;
  const clamp = (x) => Math.max(lo, Math.min(hi, x));
  const toPosition = (t) => {
    if (timed || first.timeAtDistance) return t;
    if (t <= a[0].t + offsetA) return a[0].d;
    if (t >= a.at(-1).t + offsetA) return a.at(-1).d;
    return sampleAtTime(a, t - offsetA)?.d;
  };
  const sample = (rows, offset, x) => {
    const t = timed ? x - offset : distanceClock(rows, x);
    const p = sampleAtTime(rows, t);
    if (!p?.measured) return null;
    if (typeof p.br === "boolean") p.br = Number(p.br);
    return p;
  };
  const read = (x) => {
    if (!finite(x) || x < lo || x > hi) return [null, null];
    const l = sample(a, offsetA, x),
      r = sample(b, offsetB, x);
    if (l && r && !timed) l.delta = l.t - r.t;
    return [l, r];
  };
  const seek = (x) => {
    if (!finite(x) || (!timed && !finite(distanceClock(a, clamp(x)))))
      return null;
    return toClock(clamp(x));
  };
  const points = Array.from({ length: 501 }, (_, i) =>
    read(i === 500 ? hi : lo + ((hi - lo) * i) / 500),
  );
  const channels = [...metrics];
  if (!timed)
    channels.push({
      key: "delta",
      name: "Elapsed gap",
      unit: "s",
      precision: 3,
      single: true,
    });
  const charts = [];
  for (const channel of channels) {
    const { key } = channel;
    const values = points
      .flatMap((pair) => pair.map((p) => p?.[key]))
      .filter(finite);
    if (!values.length) continue;
    const min = channel.minimum ?? Math.min(0, ...values);
    const max = channel.maximum ?? Math.max(0, ...values);
    const span = max - min || 1;
    const paths = [];
    for (const idx of channel.single ? [0] : [0, 1]) {
      let path = "",
        previous;
      for (let k = 0; k < points.length; k++) {
        const value = points[k][idx]?.[key];
        if (!finite(value)) {
          previous = null;
          continue;
        }
        const y = (70 - (64 * (value - min)) / span).toFixed(2);
        if (previous == null) path += "M" + k + " " + y;
        else if (channel.step) path += "H" + k + "V" + y;
        else path += "L" + k + " " + y;
        previous = y;
      }
      paths.push(path);
    }
    charts.push({
      ...channel,
      min,
      max,
      paths,
      baseline: min < 0 ? 70 + (64 * min) / span : null,
    });
  }
  const zones = timed ? [] : brakingZones(a, b, lo, hi);
  return { lo, hi, timed, read, seek, toPosition, charts, zones };
}

function csvField(value) {
  if (value == null || (typeof value === "number" && !finite(value))) return "";
  if (typeof value === "number" || typeof value === "boolean")
    return String(value);
  const text = String(value);
  const safe = /^[\s]*[-=+@]/.test(text) ? "'" + text : text;
  return '"' + safe.replaceAll('"', '""') + '"';
}

// Export original rows, retaining each source's sample frequency rather
// than rounding to the 501 evenly-spaced display coordinates.
export function exportTelemetry(drivers, sessionId, format) {
  const traces = drivers.map((d) => ({
    driver: d.driver_code || d.code,
    label: d.label || d.code,
    lap: d.lap_number,
    source: d.source,
    time_basis: d.segment ? "session_seconds" : "lap_seconds",
    offset_seconds: d.start_offset_s || 0,
    car: carRows(d),
    positions: d.telemetry || [],
  }));
  if (format === "json") return JSON.stringify({ session: sessionId, traces });
  const header = [
    "session",
    "driver",
    "label",
    "lap",
    "source",
    "time_basis",
    "offset_seconds",
    "channel",
    "t_s",
    "distance_m",
    "speed_kmh",
    "throttle_pct",
    "brake",
    "gear",
    "rpm",
    "drs_code",
    "x",
    "y",
    "z",
  ];
  const lines = [header.join(",")];
  for (const d of traces) {
    const base = [
      sessionId,
      d.driver,
      d.label,
      d.lap,
      d.source,
      d.time_basis,
      d.offset_seconds,
    ];
    const series =
      d.positions === d.car
        ? [["merged", d.car]]
        : [
            ["car", d.car],
            ["position", d.positions],
          ];
    for (const [name, rows] of series) {
      for (const p of rows)
        lines.push(
          [
            ...base,
            name,
            p.t,
            p.d,
            p.s,
            p.th,
            p.br,
            p.g,
            p.rpm,
            p.drs,
            p.x,
            p.y,
            p.z,
          ]
            .map(csvField)
            .join(","),
        );
    }
  }
  return lines.join("\r\n");
}
