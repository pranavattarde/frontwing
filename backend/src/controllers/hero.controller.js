const { HeroService } = require('../services/hero.service');

class HeroController {
  static async getCurrent(req, res) {
    try {
      const data = await HeroService.getCurrentHero();
      if (!data) return res.status(503).json({ status: 'unavailable' });
      return res.json(data);
    } catch (err) {
      console.error('[HeroController] Failed to get hero data:', err.message);
      return res.status(500).json({ error: 'Failed to retrieve hero content' });
    }
  }

  static async refresh(req, res) {
    try {
      const data = await HeroService.refreshHero();
      if (!data.event_name || data.freshness !== 'fresh' || data.source !== 'fastf1_classification_v2' || data.refresh_status === 'stale') return res.status(503).json({status:'stale', data});
      return res.json({ status: 'refreshed', data });
    } catch (err) {
      console.error('[HeroController] Failed to refresh hero data:', err.message, err.stack);
      const isProd = process.env.NODE_ENV === 'production';
      return res.status(500).json({
        error: 'Failed to refresh hero content',
        ...(isProd ? {} : { details: err.message })
      });
    }
  }
}

module.exports = { HeroController };
