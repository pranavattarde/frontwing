const { pool } = require('../config/db');

// Keep the chosen moment and its timing-line samples on the same database revision.
// Resolving the classified race first also lets the homepage show a new result
// while its evidence is still being indexed.
async function featuredRace() {
  const { rows } = await pool.query(`
    WITH latest AS (
      SELECT s.id, r.year, r.name, r.round, s.date::text AS date
      FROM races r JOIN sessions s ON s.race_id = r.id
      WHERE lower(s.type) = 'race' AND s.date <= CURRENT_DATE AND EXISTS (
        SELECT 1 FROM race_results rr WHERE rr.session_id = s.id AND rr.position = 1
      )
      ORDER BY r.year DESC, r.round DESC, s.id LIMIT 1
    ), feature AS (
      SELECT l.*, e.source, e.revision, e.report->'moments'->0 AS moment
      FROM latest l LEFT JOIN race_evidence e ON e.session_id = l.id
    )
    SELECT f.*, (
      SELECT jsonb_object_agg(d.code, d.last_name) FROM race_results rr
      JOIN drivers d ON d.id = rr.driver_id
      WHERE rr.session_id = f.id AND d.code IS NOT NULL
    ) AS surnames, coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'lap', a.lap, 'lead', round((b.timing->>'end')::numeric - (a.timing->>'end')::numeric, 3),
        'pitA', coalesce((a.timing->>'in')::boolean, false),
        'pitB', coalesce((b.timing->>'in')::boolean, false)
      ) ORDER BY a.lap)
      FROM lap_evidence a JOIN lap_evidence b ON b.session_id = a.session_id AND b.lap = a.lap
      WHERE a.session_id = f.id AND a.driver = f.moment->>'a' AND b.driver = f.moment->>'b'
        AND a.lap BETWEEN (f.moment->>'first')::integer AND (f.moment->>'last')::integer
        AND a.timing->>'end' IS NOT NULL AND b.timing->>'end' IS NOT NULL
    ), '[]'::jsonb) AS crossings
    FROM feature f`);
  return rows[0] || null;
}

module.exports = { featuredRace };
