const { pool } = require('../config/db');

const bundled = require('../../database/telemetry-manifest.json');

async function sessionBriefing(key) {
  const { rows } = await pool.query(`
    SELECT s.id, s.type, s.status, s.date::text AS date, s.data_revision AS revision,
           r.name, r.year, r.round, c.name AS circuit, c.country,
           sync.source AS timing_source, sync.checked_at AS timing_checked_at
    FROM sessions s JOIN races r ON r.id=s.race_id LEFT JOIN circuits c ON c.id=r.circuit_id
    LEFT JOIN published_race_sync sync ON sync.session_id=s.id
    WHERE ($1='latest' AND lower(s.type)='race' AND s.date<=CURRENT_DATE
            AND EXISTS(SELECT 1 FROM race_results rr WHERE rr.session_id=s.id AND rr.position=1))
       OR s.id=$1 OR (s.race_id=$1 AND lower(s.type)='race')
       OR ($1='aut-2024' AND r.year=2024 AND lower(r.name)='austrian grand prix' AND lower(s.type)='race')
    ORDER BY (s.id=$1) DESC, s.date DESC, r.year DESC, r.round DESC, s.id LIMIT 1`, [key]);
  if (!rows.length) return null;
  const session = rows[0];
  const participants = await pool.query(`
    WITH timing AS (
      SELECT driver_id, count(lap_time_ms)::int AS timed_laps, max(lap_number) AS last_lap,
             min(lap_time_ms) FILTER (WHERE is_valid AND lap_time_ms>0) AS best_lap_ms
      FROM laps WHERE session_id=$1 GROUP BY driver_id
    ), tyres AS (
      SELECT driver_id, json_agg(json_build_object('number',stint_number,'compound',compound,
        'first',start_lap,'last',end_lap) ORDER BY stint_number) AS stints
      FROM stints WHERE session_id=$1 GROUP BY driver_id
    ), results AS (SELECT * FROM race_results WHERE session_id=$1),
    roster AS (SELECT driver_id FROM timing UNION SELECT driver_id FROM results UNION SELECT driver_id FROM tyres)
    SELECT d.id, d.code, concat_ws(' ',d.first_name,d.last_name) AS name, c.name AS team,
           r.position, r.grid_position, r.status, r.points, t.timed_laps, t.last_lap,
           t.best_lap_ms, coalesce(y.stints,'[]') AS stints
    FROM roster JOIN drivers d ON d.id=roster.driver_id
    LEFT JOIN results r USING(driver_id) LEFT JOIN constructors c ON c.id=r.constructor_id
    LEFT JOIN timing t USING(driver_id) LEFT JOIN tyres y USING(driver_id)
    ORDER BY r.position NULLS LAST, d.code`, [session.id]);
  const { rows: [coverage] } = await pool.query(`SELECT count(*)::int AS catalogued_laps,
    count(*) FILTER (WHERE sample_data IS NOT NULL)::int AS shared_laps,
    max(captured_at) AS last_capture, array_agg(DISTINCT source) FILTER (WHERE source IS NOT NULL) AS sources
    FROM telemetry_metadata WHERE session_id=$1`, [session.id]);
  return { ...session, drivers: participants.rows, telemetry: { ...coverage, bundled: bundled[session.id] || null } };
}

module.exports = { sessionBriefing };
