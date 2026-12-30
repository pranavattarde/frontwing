import { lapCompound, replayEntry } from "./replayEntry.js";

export function raceIndex(manifest, session, roster = []) {
  const { centerline, duration_s, chunk_s } = manifest;
  if (
    !Array.isArray(centerline) ||
    centerline.length < 3 ||
    !(duration_s > 0 && chunk_s > 0)
  )
    throw Error("This race has no usable circuit trace yet.");
  const entries = new Map(session.drivers.map((d) => [d.code, d]));
  for (const d of roster) {
    const result = entries.get(d.code);
    entries.set(d.code, { ...result, ...d, ...replayEntry(d.code, d, result) });
  }
  const timed = manifest.laps
    .filter((r) => Number.isFinite(r.start) && r.lap > 0)
    .map((r) => ({ ...r }))
    .sort((a, b) => a.start - b.start);
  const byDriver = new Map(),
    crossings = [],
    jumps = new Map(),
    best = [null, null, null];
  for (const lap of timed) {
    lap.compound = lapCompound(
      lap.compound,
      lap.lap,
      entries.get(lap.driver)?.stints ?? entries.get(lap.driver)?.archivedStints,
    );
    if (!byDriver.has(lap.driver)) byDriver.set(lap.driver, []);
    const laps = byDriver.get(lap.driver);
    const previous = laps.at(-1);
    // A reported duration and the next acquisition timestamp can disagree by
    // a fraction of a second. Use a single crossing on the replay clock, but
    // retain the official duration. Do not bridge missing laps or long gaps.
    if (
      previous?.lap + 1 === lap.lap &&
      Number.isFinite(previous.end) &&
      Math.abs(previous.end - lap.start) <= 1
    )
      previous.end = lap.start;
    laps.push(lap);
    if (!jumps.has(lap.lap)) jumps.set(lap.lap, lap);
    if (Number.isFinite(lap.end)) crossings.push(lap);
    let start = lap.start;
    lap.sectors?.forEach((s, i) => {
      if (i < 3 && s > 0 && (!best[i] || s < best[i].seconds))
        best[i] = { seconds: s, driver: lap.driver, lap: lap.lap, start };
      start = start != null && s > 0 ? start + s : null;
    });
  }
  if (!timed.length) throw Error("No recorded lap starts are available.");
  const cx = centerline[0][0],
    cy = centerline[0][1],
    cz = centerline[0][2] ?? 0;
  const convert = ([x, y, z]) => [
    (x - cx) * 0.014,
    ((z ?? cz) - cz) * 0.014,
    (y - cy) * 0.014,
  ];
  const circuit = {
    key: session.id,
    name: session.circuit || session.name,
    units_per_metre: 0.14,
    centerline: centerline.map(convert),
  };
  return {
    entries,
    byDriver,
    best,
    circuit,
    convert,
    manifest,
    jumps: [...jumps.values()].sort((a, b) => a.lap - b.lap),
    crossings: crossings.sort((a, b) => a.end - b.end),
  };
}

export function describeSegment(index, payload) {
  const m = index.manifest;
  if (payload.session_id !== m.session_id || payload.revision !== m.revision)
    throw Error(
      "Timing revision changed. Reload the race for the latest recording.",
    );
  const rows = [];
  for (const row of payload.drivers) {
    const entry = index.entries.get(row.code) || {};
    if (!(row.xy?.length >= 2)) continue;
    const last = index.byDriver.get(row.code)?.at(-1);
    // Retired cars can continue transmitting a fixed coordinate and zeros.
    // A car standing in its pit box with more laps is still part of the race.
    if (
      last &&
      (last.end ?? last.start) < payload.start &&
      row.xy.every(([, x, y]) => x === row.xy[0][1] && y === row.xy[0][2]) &&
      !row.car?.some(([, speed]) => speed > 0)
    )
      continue;
    const telemetry = row.xy.map(([t, ...xyz]) => {
      const [x, y, z] = index.convert(xyz);
      return { t, x, y, z };
    });
    let d = 0;
    const car_samples = (row.car || []).map(
      ([t, s, th, br, g, rpm, drs], i) => {
        const prev = row.car[i - 1];
        if (
          prev &&
          t - prev[0] <= 3 &&
          Number.isFinite(s) &&
          Number.isFinite(prev[1])
        )
          d += ((t - prev[0]) * (s + prev[1])) / 7.2;
        return { t, s, th, br, g, rpm, drs, d };
      },
    );
    rows.push({
      code: row.code,
      ...replayEntry(row.code, row, index.byDriver.get(row.code)?.[0], entry),
      name: entry.name || row.code,
      compoundAt: (t) => lapAt(index, row.code, t)?.compound ?? null,
      telemetry,
      car_samples,
      quality: row.quality,
      source: payload.source,
      segment: true,
      lap_time_s: m.duration_s,
      start_offset_s: 0,
    });
  }
  return rows;
}

export function lapAt(index, code, t) {
  const last = index.byDriver.get(code)?.findLast((l) => l.start <= t);
  return last &&
    (last.end == null ? t < last.start + index.manifest.chunk_s : t <= last.end)
    ? last
    : null;
}

// Order by the last completed crossing. Never present a future classification
// as live order, especially during the first lap or a pit stop.
export function timingAt(index, t) {
  const latest = new Map(),
    first = new Map();
  for (const line of index.crossings) {
    if (line.end > t) break;
    latest.set(line.driver, line);
    if (!first.has(line.lap)) first.set(line.lap, line);
  }
  return [...index.byDriver.keys()]
    .map((code) => {
      const line = latest.get(code),
        lap = lapAt(index, code, t);
      const gap = line ? line.end - first.get(line.lap).end : null;
      return {
        code,
        lap,
        line,
        gap,
        grid: index.entries.get(code)?.grid_position,
      };
    })
    .sort(
      (a, b) =>
        (b.line?.lap || 0) - (a.line?.lap || 0) ||
        (a.line?.end || 0) - (b.line?.end || 0) ||
        (a.grid || 99) - (b.grid || 99),
    );
}

export function chunkIndex(m, t) {
  return Math.max(
    0,
    Math.min(
      Math.floor(t / m.chunk_s),
      Math.ceil(m.duration_s / m.chunk_s) - 1,
    ),
  );
}
export function raceUrl(id, time, driver, view) {
  const params = new URLSearchParams({ t: time.toFixed(3), driver, view });
  return "/ghost-battle/" + encodeURIComponent(id) + "/race?" + params;
}
