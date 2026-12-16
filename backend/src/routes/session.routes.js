const { Router } = require('express');
const { SessionController } = require('../controllers/session.controller');
const { authenticateJWT, optionalAuth } = require('../middleware/auth.middleware');
const { validateBody, sessionLoadSchema } = require('../middleware/validation.middleware');

const { queryLimiter } = require('../middleware/rate_limit.middleware');
const { sessionBriefing } = require('../services/session-briefing.service');
const { readPublic } = require('../services/publications');
const { fetchAI } = require('../services/ai-client');
const { z } = require('zod');
const router = Router();

const { featuredRace } = require('../services/featured-race.service');
const { insights } = require('../services/insights');
const { pool } = require('../config/db');

// Return only published sporting data. One bounded inventory is faster than
// loading an entire season of briefing pages to decide what's missing.
router.get('/archive/coverage', async (_req,res,next) => {
  try {
    const { rows } = await pool.query(`
      WITH driver_timing AS MATERIALIZED (
        SELECT rr.session_id,rr.driver_id,rr.position,rr.laps_completed,
          count(l.lap_number) AS timed_laps,
          count(l.lap_number) FILTER(WHERE l.lap_number BETWEEN 1 AND rr.laps_completed) AS covered_laps
        FROM race_results rr LEFT JOIN laps l
          ON l.session_id=rr.session_id AND l.driver_id=rr.driver_id AND l.lap_time_ms>0
        GROUP BY rr.id
      ), entries AS MATERIALIZED (
        SELECT session_id, count(*)::int AS entrants, count(*) FILTER(WHERE position=1)::int AS winners,
          count(DISTINCT position)::int AS positions, count(DISTINCT d.code)::int AS driver_codes,
          sum(timed_laps)::int AS timed_laps, count(*) FILTER(WHERE timed_laps>0)::int AS timed_drivers,
          sum(greatest(coalesce(laps_completed,0)-covered_laps,0))::int AS missing_laps
        FROM driver_timing t JOIN drivers d ON d.id=t.driver_id GROUP BY session_id
      )
      SELECT r.year,r.round,r.name,s.id AS session_id,s.date::text AS date, e.entrants,e.winners,
        e.positions,e.driver_codes,e.timed_laps,e.timed_drivers,coalesce(e.missing_laps,0) AS missing_laps,
        p.source,p.checked_at, ev.revision AS evidence_revision
      FROM races r JOIN sessions s ON s.race_id=r.id
      LEFT JOIN entries e ON e.session_id=s.id
      LEFT JOIN published_race_sync p ON p.session_id=s.id
      LEFT JOIN race_evidence ev ON ev.session_id=s.id
      WHERE r.year>=2018 AND lower(s.type)='race' AND s.date<=CURRENT_DATE
      ORDER BY r.year DESC,r.round`);
    res.set('Cache-Control','no-store');
    return res.json({races:rows});
  } catch (err) { return next(err); }
});

const insightsQuery = z.object({
  year: z.string().regex(/^(19|20)\d{2}$/).transform(Number).optional(),
  driver: z.string().regex(/^[a-zA-Z0-9]{2,3}$/).transform(value => value.toUpperCase()).optional()
});

router.get('/insights/:report(teams|dna)', async (req, res, next) => {
  const params = insightsQuery.safeParse(req.query);
  if (!params.success) return res.status(400).json({ error: 'Use a four-digit year and a driver code.' });
  try {
    const { report } = req.params;
    const key = JSON.stringify([report, params.data.year, report === 'dna' && params.data.driver]);
    const result = await readPublic(key, version => insights(report, params.data, version));
    if (!result) return res.status(404).json({ error: 'No classified races for that year or driver.' });
    res.set('Cache-Control', result.stale ? 'no-store' : 'no-cache');
    return res.json(result);
  } catch (error) { next(error); }
});

router.get('/latest/feature', async (req, res, next) => {
  try {
    const race = await readPublic('feature', featuredRace);
    if (!race) return res.status(404).json({ error: 'No classified race is available yet.' });
    res.set('Cache-Control', 'no-cache');
    return res.json(race);
  } catch (error) { next(error); }
});

async function loadBriefing(id) {
  const data = await sessionBriefing(id);
  if (data || !/^20[0-9]{2}_[\p{L}0-9_-]{1,65}_gp_race$/u.test(id)) return data;
  const base = process.env.AI_SERVICE_URL || 'https://pranav722-frontwing-ai-services.hf.space';
  const match = await fetchAI(base + '/calendar/races/' + encodeURIComponent(id), { signal: AbortSignal.timeout(145000) });
  if (match.ok) return sessionBriefing((await match.json()).session_id);
  if (match.status === 404) return null;
  throw Object.assign(new Error('The historical timing archive is temporarily unavailable.'), { status: 503 });
}

router.get('/:id/briefing', async (req, res, next) => {
  try {
    const { id } = req.params;
    const briefing = await readPublic('briefing:' + id, () => loadBriefing(id), id === 'latest' ? 1800 : 21600);
    if (!briefing) return res.status(404).json({ error: 'This session is unavailable in the race archive.' });
    res.set('Cache-Control', briefing.stale ? 'no-store' : 'no-cache');
    return res.json(briefing);
  } catch (error) { next(error); }
});

const scenario = z.object({
  driver_id: z.string().min(1).max(50),
  simulated_pit_lap: z.number().int().positive(),
  target_compound: z.enum(['SOFT', 'MEDIUM', 'HARD', 'INTERMEDIATE', 'WET']).optional()
});
router.post('/:id/simulate', authenticateJWT, queryLimiter, validateBody(scenario), async (req, res, next) => {
  try {
    const session = await sessionBriefing(req.params.id);
    const driver = session?.drivers.find(row => row.id === req.body.driver_id);
    if (!driver?.position || !driver.stints.length || !driver.timed_laps || req.body.simulated_pit_lap >= driver.last_lap)
      return res.status(422).json({ error: 'Choose a recorded driver and a pit lap within their race distance.' });
    const base = process.env.AI_SERVICE_URL || 'https://pranav722-frontwing-ai-services.hf.space';
    const response = await fetchAI(base + '/simulate', { method: 'POST', signal: AbortSignal.timeout(45000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...req.body, session_id: session.id, save_to_db: false }) });
    if (!response.ok) return res.status(response.status >= 500 ? 503 : 422).json({ error: 'The model could not project this scenario.' });
    const { results } = await response.json();
    if (results?.session_id !== session.id || results.driver_id !== driver.id)
      return res.status(502).json({ error: 'The simulation did not match this session.' });
    return res.json(results);
  } catch (error) { next(error); }
});


router.post('/load', authenticateJWT, queryLimiter, validateBody(sessionLoadSchema), SessionController.load);
router.get('/backfill-status/:sessionId', optionalAuth, SessionController.backfillStatus);

module.exports = router;
