const { EditorialService } = require('../services/editorial.service');

class EditorialController {
  static async getCurrent(req, res) {
    try {
      const data = await EditorialService.getCurrentEditorial();
      if (!data) return res.status(503).json({ status: 'unavailable' });
      return res.json(data);
    } catch (err) {
      console.error('[EditorialController] Failed to get editorial data:', err.message);
      return res.status(500).json({ error: 'Failed to retrieve editorial content' });
    }
  }

  static async refresh(req, res) {
    try {
      const data = await EditorialService.refreshEditorial();
      if (data.status === 'cached_fallback') return res.status(503).json({ status: 'stale', data });
      return res.json({ status: 'refreshed', data });
    } catch (err) {
      console.error('[EditorialController] Failed to refresh editorial data:', err.message, err.stack);
      const isProd = process.env.NODE_ENV === 'production';
      return res.status(500).json({
        error: 'Failed to refresh editorial content',
        ...(isProd ? {} : { details: err.message })
      });
    }
  }
}

module.exports = { EditorialController };
