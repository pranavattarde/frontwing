const { Router } = require('express');
const { fetchAI } = require('../services/ai-client');
const { requireMaintenance } = require('../middleware/maintenance');
const { ghostBattleLimiter } = require('../middleware/rate_limit.middleware');
const { publicReplays, sendDocument } = require('../services/replay-cache');
const { GhostBattleService } = require('../services/ghost_battle.service');
const { invalidatePublic } = require('../services/publications');

const router = Router();
const base = process.env.AI_SERVICE_URL || 'https://pranav722-frontwing-ai-services.hf.space';
router.param('id', (req, res, next, id) => /^[\p{L}0-9_-]{1,100}$/u.test(id) ? next() : res.sendStatus(400));
router.param('driver', (req, res, next, code) => /^[A-Z0-9]{2,3}$/.test(code) ? next() : res.sendStatus(400));
router.param('lap', (req, res, next, lap) => /^[1-9]\d{0,2}$/.test(lap) ? next() : res.sendStatus(400));

function forward(path, publishes = false) {
  return async (req, res, next) => {
    try {
      const reply = await fetchAI(base + path(req.params), { method: req.method, signal: AbortSignal.timeout(150000) });
      const data = await reply.json();
      if (!reply.ok) return res.status(reply.status).json({ error: data.detail || 'Race archive unavailable.' });
      if (data.updated_sessions?.length) {
        await Promise.all(data.updated_sessions.map(id => publicReplays.invalidate('channels:' + id)));
      }
      if (publishes) {
        const changed = (data.rounds || [data]).filter(r => r.session_id && ['published', 'checked'].includes(r.status));
        if (changed.length) await Promise.all([
          invalidatePublic(),
          ...changed.map(r => GhostBattleService.invalidateSession(r.session_id))
        ]);
      }
      return res.json(data);
    } catch (error) { return next(error); }
  };
}
function timingDocument(suffix, ttl, valid) {
  return async (req, res, next) => {
    const resource = suffix(req.params);
    const url = '/race-evidence/' + encodeURIComponent(req.params.id) + resource;
    try {
      // A new trace can arrive independently of the classification revision.
      const dependency = resource === '' ? 'channels:' + req.params.id : undefined;
      const version = req.params.driver && typeof req.query.v === 'string' && req.query.v.length <= 180 ? req.query.v : '';
      const entry = await publicReplays([url, version], ttl, async () => {
        const reply = await fetchAI(base + url, { signal: AbortSignal.timeout(145000) });
        const body = await reply.json();
        if (!reply.ok) return { status: reply.status, body: {
          error: typeof body.detail === 'string' && reply.status < 500 ? body.detail : 'The timing archive is temporarily unavailable.'
        } };
        if (body.catalog_updated) await publicReplays.invalidate('channels:' + req.params.id);
        return { status: reply.status, body };
      }, { session: req.params.id, valid, dependency });
      return await sendDocument(req, res, entry);
    } catch (error) { return next(error); }
  };
}
router.get('/:id/evidence', timingDocument(() => '', 1800));
router.get('/:id/replay', timingDocument(() => '/replay', 1800));
router.get('/:id/replay/:chunk', (req, res, next) =>
  /^(?:0|[1-9]\d{0,2})$/.test(req.params.chunk) ? next() : res.sendStatus(400),
timingDocument(p => '/replay/' + p.chunk, 1800));
router.get('/:id/laps/:driver/:lap', ghostBattleLimiter,
  timingDocument(p => '/laps/' + p.driver + '/' + p.lap, 300, data => data.car?.length > 1 && data.xy?.length > 1));
router.get('/:id/forecast/:identity/:lap', (req,res,next) => /^[A-Za-z0-9_-]{1,50}$/.test(req.params.identity) ? next() : res.sendStatus(400),
  timingDocument(p => '/forecast/' + p.identity + '/' + p.lap, 300, data => !!data.forecast));
router.post('/reconcile/:offset', requireMaintenance, (req,res,next) => /^[012]$/.test(req.params.offset) ? next() : res.sendStatus(400),
  forward(p => '/sessions/reconcile/' + p.offset, true));
router.post('/:id/evidence/refresh', requireMaintenance, forward(p => '/race-evidence/' + encodeURIComponent(p.id) + '/refresh', true));
router.post('/maintenance/warm-laps', requireMaintenance, forward(() => '/maintenance/warm-laps'));
router.post('/maintenance/publication-health', requireMaintenance, forward(() => '/maintenance/publication-health'));
function archiveParams(req, res, next) {
  const { year, round } = req.params;
  if (!/^20\d{2}$/.test(year) || +year < 2018 || +year > new Date().getUTCFullYear() ||
    !/^([1-9]|[1-3]\d|40)$/.test(round)) return res.sendStatus(400);
  return next();
}
router.post('/maintenance/archive/:year/:round', requireMaintenance, archiveParams,
  forward(p => '/maintenance/archive/' + p.year + '/' + p.round, true));
router.post('/maintenance/archive-batch/:year/:round', requireMaintenance, archiveParams,
  forward(p => '/maintenance/archive-batch/' + p.year + '/' + p.round, true));
module.exports = router;
