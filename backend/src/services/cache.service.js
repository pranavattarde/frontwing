const { redisClient } = require('../config/redis');
const crypto = require('crypto');
const bundled = require('../../database/telemetry-manifest.json');
const { pool } = require('../config/db');

class CacheService {
  static DEFAULT_TTL = 86400; // 24 hours in seconds

  static async revision(session) {
    if (!redisClient.isReady) return null;
    try {
      const { rows } = await pool.query("SELECT data_revision FROM sessions WHERE id=$1", [session]);
      return (bundled[session]?.sha256 || 'unbundled') + ":" + (rows[0]?.data_revision || 0) + ":" + (await redisClient.get("revision:" + session) || "0");
    } catch {
      return null;
    }
  }

  static async key(workspace, owner, payload) {
    // Yearless questions must reselect the latest published edition at request time.
    if (!payload.session_id || payload.history.length || !/\b(?:19[5-9]\d|20\d{2})\b/.test(payload.question)) return null;
    const revision = await this.revision(payload.session_id);
    if (revision === null) return null;
    const digest = crypto.createHash('sha256').update(JSON.stringify([workspace, owner, revision, payload])).digest('hex');
    return 'answer:v5:' + digest;
  }

  static isErrorResponse(response) {
    if (!response || typeof response !== 'object') return true;
    if (response.error || response.needs_clarification ||
        ['DATA_UNAVAILABLE','missing_data','needs_clarification','error','backfill_in_progress'].includes(response.status)) return true;
    if (Object.values(response.evidence || {}).some(tool =>
      ['missing_data', 'DATA_UNAVAILABLE', 'backfilling', 'error', 'entity_not_found'].includes(tool?.status))) return true;
    if (Array.isArray(response.errors) && response.errors.length > 0) return true;
    if (typeof response.final_answer === 'string') {
      const fa = response.final_answer.toLowerCase();
      if (
        fa.includes('something went wrong') ||
        fa.includes('internal execution error') ||
        fa.includes('no verified telemetry data') ||
        fa.includes('no verified race data') ||
        fa.includes('data_unavailable')
      ) return true;
    }
    if (response.status === 'backfilling' || response.status === 'in_progress') return true;
    if (response.intelligence_trace && Array.isArray(response.intelligence_trace.errors) && response.intelligence_trace.errors.length > 0) return true;
    return false;
  }

  static async get(key) {
    if (!key || !redisClient.isReady) return null;
    try {
      const value = await redisClient.get(key);
      return value ? JSON.parse(value) : null;
    } catch { return null; }
  }

  static async set(key, data) {
    if (!key || !redisClient.isReady || this.isErrorResponse(data)) return;
    // A season table changes independently of the session selected in the UI.
    if (data.query_type === 'standings') return;
    try { await redisClient.setEx(key, this.DEFAULT_TTL, JSON.stringify(data)); }
    catch { /* The database remains authoritative. */ }
  }

  static async invalidateSessionCache(session) {
    if (session) await require('./publications').invalidatePublic();
    if (session && redisClient.isReady) await redisClient.incr('revision:' + session);
  }
}

module.exports = { CacheService };
