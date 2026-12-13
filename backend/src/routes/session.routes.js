const { Router } = require('express');
const { SessionController } = require('../controllers/session.controller');
const { authenticateJWT, optionalAuth } = require('../middleware/auth.middleware');
const { validateBody, sessionLoadSchema } = require('../middleware/validation.middleware');

const { queryLimiter } = require('../middleware/rate_limit.middleware');
const { sessionBriefing } = require('../services/session-briefing.service');
const { fetchAI } = require('../services/ai-client');
const { z } = require('zod');
const router = Router();

const { featuredRace } = require('../services/featured-race.service');
const { insights } = require('../services/insights');

const insightsQuery = z.object({
  year: z.string().regex(/^(19|20)\d{2}$/).transform(Number).optional(),
  driver: z.string().regex(/^[a-zA-Z0-9]{2,3}$/).transform(value => value.toUpperCase()).optional()
});

router.get('/insights/:report(teams|dna)', async (req, res, next) => {
  const params = insightsQuery.safeParse(req.query);
  if (!params.success) return res.status(400).json({ error: 'Use a four-digit year and a driver code.' });
  try {
    const result = await insights(req.params.report, params.data);
    if (!result) return res.status(404).json({ error: 'No classified races for that year or driver.' });
    res.set('Cache-Control', 'public, max-age=60');
    return res.json(result);
  } catch (error) { next(error); }
});

router.get('/latest/feature', async (req, res, next) => {
  try {
    const race = await featuredRace();
    if (!race) return res.status(404).json({ error: 'No classified race is available yet.' });
    res.set('Cache-Control', 'public, max-age=60');
    return res.json(race);
  } catch (error) { next(error); }
});

router.get('/:id/briefing', async (req, res, next) => {
  try {
    let briefing = await sessionBriefing(req.params.id);
    if (!briefing && /^20[0-9]{2}_[\p{L}0-9_-]{1,65}_gp_race$/u.test(req.params.id)) {
      const base = process.env.AI_SERVICE_URL || 'https://pranav722-frontwing-ai-services.hf.space';
      const match = await fetchAI(base + '/calendar/races/' + encodeURIComponent(req.params.id), { signal: AbortSignal.timeout(145000) });
      if (match.ok) briefing = await sessionBriefing((await match.json()).session_id);
      else if (match.status !== 404) return res.status(503).json({ error: 'The historical timing archive is temporarily unavailable.' });
    }
    if (!briefing) return res.status(404).json({ error: 'This session is unavailable in the race archive.' });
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
