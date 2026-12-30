const { GhostBattleService } = require('../services/ghost_battle.service');
const { sendDocument } = require('../services/replay-cache');

// Never return database driver messages, upstream responses, or local paths.
// Invalid selections are terminal, while transient failures can use the archive.
function catalogueError(res, err) {
  const status = [400, 404, 422, 429].includes(err.status) ? err.status : 503;
  console.error('[GhostBattleController] Catalogue request failed', err.name, err.code || err.status);
  const message = status === 503 || status === 429
    ? 'The timing catalogue is temporarily unavailable.'
    : 'This race selection is unavailable.';
  return res.status(status).json({ status: 'error', message });
}

class GhostBattleController {
  /**
   * GET /ghost-battle/available-years
   */
  static async getAvailableYears(req, res) {
    try {
      const data = await GhostBattleService.getAvailableYears();
      return res.json(data);
    } catch (err) {
      return catalogueError(res, err);
    }
  }

  /**
   * GET /ghost-battle/available-gps?year=X
   */
  static async getAvailableGPs(req, res) {
    try {
      const year = req.query.year || req.query.season || new Date().getUTCFullYear();
      const data = await GhostBattleService.getAvailableGPs(year);
      return res.json(data);
    } catch (err) {
      return catalogueError(res, err);
    }
  }

  /**
   * GET /ghost-battle/drivers-teams?session_id=X
   */
  static async getDriversTeams(req, res) {
    try {
      const sessionId = req.query.session_id || req.query.session;
      if (!sessionId) {
        return res.status(400).json({ status: 'error', message: 'session_id query parameter is required.' });
      }
      const data = await GhostBattleService.getDriversAndTeams(sessionId);
      return res.json(data);
    } catch (err) {
      return catalogueError(res, err);
    }
  }

  /**
   * POST /ghost-battle/data
   */
  static async getGhostBattleData(req, res) {
    try {
      const { session_id, driver_ids } = req.body;

      if (!session_id) {
        return res.status(400).json({
          status: 'error',
          message: 'session_id is required in request body.'
        });
      }

      if (!Array.isArray(driver_ids) || driver_ids.length < 2 || driver_ids.length > 22) {
        return res.status(400).json({
          status: 'error',
          message: `Invalid driver selection: Minimum 2 and maximum 22 drivers required (received ${Array.isArray(driver_ids) ? driver_ids.length : 0}).`
        });
      }

      // Reuse the compressed archive bytes. This POST varies by its body,
      // so shared HTTP caches must never key a response by URL alone.
      const entry = await GhostBattleService.getGhostBattleData(session_id, driver_ids, { encoded: true });
      return await sendDocument(req, res, entry, { privateResponse: true });
    } catch (err) {
      console.error('[GhostBattleController] getGhostBattleData error:', err.message, err.stack);
      const statusCode = err.status || 500;
      const isProd = process.env.NODE_ENV === 'production';
      const safeMsg = statusCode === 503 ? 'The recorded position feed is temporarily unavailable. Please try again shortly.' : statusCode >= 500 && isProd
        ? 'Internal server error retrieving ghost battle telemetry'
        : err.message;
      return res.status(statusCode).json({ status: 'error', message: safeMsg });
    }
  }
}

module.exports = { GhostBattleController };
