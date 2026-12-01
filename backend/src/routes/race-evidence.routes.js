const { Router } = require('express');
const { fetchAI } = require('../services/ai-client');
const { requireMaintenance } = require('../middleware/maintenance');
const { ghostBattleLimiter } = require('../middleware/rate_limit.middleware');

const router = Router();
const base = process.env.AI_SERVICE_URL || 'https://pranav722-frontwing-ai-services.hf.space';
router.param('id', (req, res, next, id) => /^[\p{L}0-9_-]{1,100}$/u.test(id) ? next() : res.sendStatus(400));
router.param('driver', (req, res, next, code) => /^[A-Z0-9]{2,3}$/.test(code) ? next() : res.sendStatus(400));
router.param('lap', (req, res, next, lap) => /^[1-9]\d{0,2}$/.test(lap) ? next() : res.sendStatus(400));

function forward(path) {
  return async (req, res, next) => {
    try {
      const reply = await fetchAI(base + path(req.params), { method: req.method, signal: AbortSignal.timeout(150000) });
      const data = await reply.json();
      if (!reply.ok) return res.status(reply.status).json({ error: data.detail || 'Race archive unavailable.' });
      return res.json(data);
    } catch (error) { return next(error); }
  };
}
router.get('/:id/evidence', forward(p => '/race-evidence/' + encodeURIComponent(p.id)));
router.get('/:id/laps/:driver/:lap', ghostBattleLimiter, forward(p => '/race-evidence/' + encodeURIComponent(p.id) + '/laps/' + p.driver + '/' + p.lap));
router.get('/:id/forecast/:identity/:lap', (req,res,next) => /^[A-Za-z0-9_-]{1,50}$/.test(req.params.identity) ? next() : res.sendStatus(400),
  forward(p => '/race-evidence/' + encodeURIComponent(p.id) + '/forecast/' + p.identity + '/' + p.lap));
router.post('/reconcile/:offset', requireMaintenance, (req,res,next) => /^[012]$/.test(req.params.offset) ? next() : res.sendStatus(400),
  forward(p => '/sessions/reconcile/' + p.offset));
router.post('/:id/evidence/refresh', requireMaintenance, forward(p => '/race-evidence/' + encodeURIComponent(p.id) + '/refresh'));
router.post('/maintenance/warm-laps', requireMaintenance, forward(() => '/maintenance/warm-laps'));
router.post('/maintenance/publication-health', requireMaintenance, forward(() => '/maintenance/publication-health'));
module.exports = router;
