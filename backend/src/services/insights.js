const { pool } = require('../config/db');
const intervals = require('../../database/telemetry-intervals.json');
const { GhostBattleService } = require('./ghost_battle.service');

// Historical imports can contain more than one session per weekend and more
// than one database identity for a single entrant. Count each exactly once.
const FIELD = `
  WITH classified AS (
    SELECT DISTINCT ON (s.race_id) s.id, s.race_id
    FROM sessions s JOIN race_results rr ON rr.session_id=s.id
    WHERE lower(s.type)='race' AND s.date<=CURRENT_DATE
    GROUP BY s.id, s.race_id
    HAVING bool_or(rr.position=1)
    ORDER BY s.race_id, count(rr.position) DESC, s.data_revision DESC, s.id
  )
  SELECT DISTINCT ON (s.id,d.code) s.id AS session_id, r.year,r.round,r.name,
    r.circuit_id,c.name AS circuit, coalesce(timing.id,rr.driver_id) AS driver_id,
    d.code,concat_ws(' ',d.first_name,d.last_name) AS driver_name,
    rr.constructor_id AS team_id,t.name AS team,nullif(rr.grid_position,0) AS grid,
    nullif(rr.position,0) AS position,rr.points::float AS points
  FROM classified s JOIN races r ON r.id=s.race_id
  JOIN race_results rr ON rr.session_id=s.id JOIN drivers d ON d.id=rr.driver_id
  LEFT JOIN constructors t ON t.id=rr.constructor_id LEFT JOIN circuits c ON c.id=r.circuit_id
  LEFT JOIN LATERAL (
    SELECT a.id FROM drivers a WHERE a.code=d.code
    AND EXISTS (SELECT FROM laps l WHERE l.session_id=s.id AND l.driver_id=a.id)
    ORDER BY (a.id=rr.driver_id) DESC,a.id LIMIT 1
  ) timing ON TRUE
  WHERE d.code IS NOT NULL AND d.code<>''
  ORDER BY s.id,d.code,rr.created_at DESC,rr.id DESC`;

// Join the selected entrants by the composite keys already indexed in
// migrations 01, 06 and 18. Avoid fetching any telemetry in the field query.
const PACE = `
  WITH clean AS (
    SELECT l.session_id,l.driver_id,l.lap_number,l.lap_time_ms AS ms
    FROM unnest($1::text[], $2::text[], $3::text[]) d(sid,id,code)
    JOIN laps l ON l.session_id=d.sid AND l.driver_id=d.id
    LEFT JOIN lap_evidence e ON e.session_id=l.session_id AND e.driver=d.code AND e.lap=l.lap_number
    WHERE l.is_valid AND l.lap_number>1 AND l.lap_time_ms BETWEEN 25000 AND 240000
      AND NOT l.is_pit_out_lap AND upper(coalesce(l.compound,'')) NOT IN ('INTERMEDIATE','WET')
      AND upper(coalesce(e.timing->>'compound','')) NOT IN ('INTERMEDIATE','WET')
      AND coalesce(e.timing->>'in','false')<>'true' AND coalesce(e.timing->>'out','false')<>'true'
      AND NOT EXISTS (SELECT FROM laps o WHERE o.session_id=l.session_id AND o.driver_id=l.driver_id
        AND o.lap_number=l.lap_number+1 AND o.is_pit_out_lap)
      AND NOT EXISTS (SELECT FROM stints st WHERE st.session_id=l.session_id AND st.driver_id=l.driver_id
        AND st.stint_number>1 AND st.start_lap BETWEEN l.lap_number AND l.lap_number+1)
  ), reference AS (
    SELECT session_id,lap_number,percentile_cont(.5) WITHIN GROUP (ORDER BY ms) AS median
    FROM clean GROUP BY session_id,lap_number HAVING count(*)>=5
  )
  SELECT session_id,driver_id,array_agg(lap_number ORDER BY lap_number) AS numbers,
    array_agg((ms/median-1)*100 ORDER BY lap_number) AS deltas
  FROM clean JOIN reference USING(session_id,lap_number)
  WHERE ms BETWEEN .93*median AND 1.07*median GROUP BY session_id,driver_id`;

// Read a bounded sample for the selected driver only. Prefer validated
// traces and sample across the race instead of always taking the fastest lap.
const TRACES = `
  SELECT d.sid, t.lap, t.raw, t.buckets FROM jsonb_to_recordset($1::jsonb)
    AS d(sid text, id text, code text, numbers integer[])
  CROSS JOIN LATERAL (
    SELECT n.lap, CASE WHEN e.car THEN e.samples->'car' END AS raw, m.sample_data AS buckets
    FROM unnest(d.numbers) n(lap)
    LEFT JOIN lap_evidence e ON e.session_id=d.sid AND e.driver=d.code AND e.lap=n.lap
    LEFT JOIN telemetry_metadata m ON m.session_id=d.sid AND m.driver_id=d.id AND m.lap_number=n.lap
    WHERE (e.car AND e.samples IS NOT NULL) OR m.sample_data IS NOT NULL
    ORDER BY e.car DESC NULLS LAST, md5(d.sid||':'||n.lap::text) LIMIT 5
  ) t`;

function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function round(value, digits = 3) {
  return Number.isFinite(value) ? Number(value.toFixed(digits)) : null;
}

function pace(rows) {
  const times = rows.flatMap((r) => r.deltas);
  const pace = times.length >= 3 ? median(times) : null;
  return {
    laps: times.length,
    pace_pct: round(pace),
    consistency_pct: times.length >= 5 ? round(median(times.map((v) => Math.abs(v - pace)))) : null
  };
}

// Normalize direct traces to the same bucket semantics as the FastF1
// collector: mean speed and throttle, any braking in the sample interval.
function sampleLap({ raw, buckets }) {
  if (
    Array.isArray(raw) &&
    raw.length >= 50 &&
    raw.every(
      (p) =>
        Array.isArray(p) &&
        Number.isFinite(p[2]) &&
        p[2] >= 0 &&
        p[2] <= 450 &&
        Number.isFinite(p[3]) &&
        p[3] >= 0 &&
        p[3] <= 100 &&
        [0, 1].includes(p[4])
    )
  ) {
    const size = Math.floor(raw.length / 50);
    buckets = [];
    for (let i = 0; i < raw.length; i += size) {
      const chunk = raw.slice(i, i + size);
      const mean = (k) => Math.floor(chunk.reduce((n, p) => n + p[k], 0) / chunk.length);
      buckets.push({ speed: mean(2), throttle: mean(3), brake: chunk.some((p) => p[4]) });
    }
  }
  if (
    !Array.isArray(buckets) ||
    buckets.length < 40 ||
    !buckets.every(
      (p) =>
        Number.isFinite(p?.speed) &&
        p.speed >= 0 &&
        p.speed <= 450 &&
        Number.isFinite(p.throttle) &&
        p.throttle >= 0 &&
        p.throttle <= 100 &&
        typeof p.brake === 'boolean'
    )
  )
    return null;
  const peak = Math.max(...buckets.map((p) => p.speed));
  if (peak === 0) return null;
  return {
    full: (100 * buckets.filter((p) => p.throttle >= 95).length) / buckets.length,
    brake: (100 * buckets.filter((p) => p.brake).length) / buckets.length,
    peak
  };
}

function style(rows, traces) {
  const values = rows.flatMap((r) => traces.get(r.session_id) || []);
  return {
    ...pace(rows),
    telemetry_laps: values.length,
    bundled_laps: values.filter((v) => v.bundled).length,
    full_throttle_pct: round(median(values.map((v) => v.full)), 1),
    brake_pct: round(median(values.map((v) => v.brake)), 1),
    peak_kmh: values.length ? Math.max(...values.map((v) => v.peak)) : null
  };
}

function race({ session_id, year, round, name, circuit, circuit_id, archive_round }) {
  return { session_id, year, round, name, circuit, circuit_id, archive_round };
}

// Older imports numbered rounds before calendar revisions. Match on event
// identity, never on a now-ambiguous number, and retain the stored identifier.
function calendarOrder(field, schedule) {
  if (!schedule?.gps?.length) return field;
  const events = new Map(schedule.gps.map((gp) => [gp.name.toLowerCase(), gp]));
  return field
    .map((row) => {
      const gp = events.get(row.name.toLowerCase());
      if (!gp || gp.year !== row.year || !(gp.round > 0) || gp.round === row.round) return row;
      return { ...row, archive_round: row.round, round: gp.round };
    })
    .sort((a, b) => a.round - b.round);
}

async function loadCalendar(year) {
  let timer;
  try {
    return await Promise.race([
      GhostBattleService.getAvailableGPs(year),
      new Promise((resolve) => {
        timer = setTimeout(() => resolve(null), 2000);
      })
    ]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function teamKey(row) {
  const id = row.team_id?.replace(/_f1_team$/, '');
  if (id === 'red_bull_racing') return 'red_bull';
  if (id === 'rb' && row.year >= 2025) return 'racing_bulls';
  if (id === 'racing_bulls' && row.year === 2024) return 'rb';
  return id;
}

function group(rows, key) {
  const map = new Map();
  for (const row of rows) {
    const id = key(row);
    if (!map.has(id)) map.set(id, []);
    map.get(id).push(row);
  }
  return map;
}

const total = (rows) =>
  round(
    rows.reduce((n, r) => n + (r.points ?? 0), 0),
    1
  );

function teams(rows) {
  const results = [];
  for (const [id, entries] of group(
    rows.filter((r) => r.team_id),
    teamKey
  )) {
    const rounds = [...group(entries, (r) => r.session_id).values()].map((field) => ({
      ...race(field[0]),
      ...pace(field),
      points: total(field),
      drivers: field.map(({ code, grid, position, points }) => ({ code, grid, position, points }))
    }));
    const name = entries.find((r) => r.team_id === id)?.team ?? entries.at(-1).team;
    results.push({
      id,
      name,
      races: rounds.length,
      rounds,
      points: total(entries),
      ...pace(entries),
      wins: entries.filter((r) => r.position === 1).length,
      podiums: entries.filter((r) => r.position >= 1 && r.position <= 3).length
    });
  }
  return results.sort((a, b) => b.points - a.points || b.wins - a.wins || a.name.localeCompare(b.name));
}

// Some installations keep old lap files only on the worker. Their interval
// counts ship with the gateway so a comparison never needs 100 remote reads.
function sampleRace({ sid, id, code, numbers }, samples) {
  const byLap = new Map();
  for (const row of samples) {
    const point = sampleLap(row);
    if (point) byLap.set(row.lap, point);
  }
  const field = intervals[sid];
  if (field && byLap.size < 5) {
    const allowed = new Set(numbers);
    const key = Object.keys(field).find((driver) => id.endsWith('_' + driver));
    const bundled = field[id] || field[code.toLowerCase()] || field[key] || [];
    for (const [lap, count, full, brake, peak] of bundled) {
      if (byLap.size >= 5) break;
      if (!allowed.has(lap) || byLap.has(lap)) continue;
      byLap.set(lap, { full: (100 * full) / count, brake: (100 * brake) / count, peak, bundled: true });
    }
  }
  return [...byLap.values()];
}

async function dna(db, rows) {
  const input = rows
    .filter((r) => r.numbers.length)
    .map((r) => ({
      sid: r.session_id,
      id: r.driver_id,
      code: r.code,
      numbers: r.numbers
    }));
  const samples = input.length ? (await db.query(TRACES, [JSON.stringify(input)])).rows : [];
  const bySession = group(samples, (r) => r.sid);
  const traces = new Map(input.map((r) => [r.sid, sampleRace(r, bySession.get(r.sid) || [])]));
  return [...group(rows, (r) => r.year)].map(([year, entries]) => ({
    year,
    races: entries.length,
    ...style(entries, traces),
    rounds: entries.map((r) => ({
      ...race(r),
      team: r.team,
      grid: r.grid,
      position: r.position,
      ...style([r], traces)
    }))
  }));
}

// Coalesce concurrent requests. Bound both the number of cached seasons and
// driver reports, never caching raw trace JSON or failed reads.
function createInsights(db, calendar = async () => null) {
  const cache = new Map();
  let generation;
  function cached(key, load) {
    const hit = cache.get(key);
    if (hit?.until > Date.now()) return hit.value;
    if (cache.size >= 64) cache.delete(cache.keys().next().value);
    const value = load().catch((error) => {
      if (cache.get(key)?.value === value) cache.delete(key);
      throw error;
    });
    cache.set(key, { value, until: Date.now() + 120000 });
    return value;
  }
  return async (report, params, version) => {
    if (version !== generation) {
      generation = version;
      cache.clear();
    }
    const field = await cached('field', async () =>
      (await db.query(FIELD)).rows.sort(
        (a, b) => b.year - a.year || a.round - b.round || a.code.localeCompare(b.code)
      )
    );
    const years = [...new Set(field.map((r) => r.year))];
    const year = params.year ?? years[0];
    if (!years.includes(year)) return null;
    const drivers = [...group(field, (r) => r.code)]
      .map(([code, rows]) => ({
        code,
        name: rows[0].driver_name,
        count: rows.filter((r) => r.year === year).length
      }))
      .sort((a, b) => b.count - a.count || a.code.localeCompare(b.code))
      .map(({ code, name }) => ({ code, name }));
    const driver = params.driver ? drivers.find((d) => d.code === params.driver) : drivers[0];
    if (report === 'dna' && !driver) return null;
    const chosen = years.filter(
      (y) =>
        y === year ||
        (report === 'dna' &&
          y < year &&
          y >= year - 2 &&
          field.some((r) => r.year === y && r.code === driver.code))
    );
    const seasons = await Promise.all(
      chosen.map((y) =>
        cached('pace:' + y, async () => {
          const roster = field.filter((r) => r.year === y);
          const [schedule, data] = await Promise.all([
            calendar(y),
            db.query(PACE, [
              roster.map((r) => r.session_id),
              roster.map((r) => r.driver_id),
              roster.map((r) => r.code)
            ])
          ]);
          const byId = new Map(data.rows.map((r) => [r.session_id + ':' + r.driver_id, r]));
          return calendarOrder(roster, schedule).map((r) => ({
            ...r,
            deltas: [],
            numbers: [],
            ...byId.get(r.session_id + ':' + r.driver_id)
          }));
        })
      )
    );
    if (report === 'teams') return { year, years, drivers, teams: teams(seasons[0]) };
    const history = await cached('dna:' + year + ':' + driver.code, () =>
      dna(
        db,
        seasons.flat().filter((r) => r.code === driver.code)
      )
    );
    return { year, years, drivers, driver, seasons: history };
  };
}

module.exports = {
  insights: createInsights(pool, loadCalendar),
  createInsights,
  sampleLap,
  sampleRace,
  pace,
  teams,
  calendarOrder
};
