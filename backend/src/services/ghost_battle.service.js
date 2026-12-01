const { fetchAI } = require('./ai-client');
const { CacheService } = require('./cache.service');
const path = require('path');
const { execFile } = require('child_process');
const { redisClient } = require('../config/redis');
const { pool } = require('../config/db');

const CURRENT_TTL = 300;
const cacheTTL = year => Number(year) >= new Date().getUTCFullYear() ? CURRENT_TTL : 86400;

class GhostBattleService {
  static getPythonEnvironment() {
    const projectRoot = path.resolve(__dirname, '../../../');
    const pythonExe = process.platform === 'win32'
      ? path.join(projectRoot, 'ai_services/venv/Scripts/python.exe')
      : path.join(projectRoot, 'ai_services/venv/bin/python');
    return { projectRoot, pythonExe };
  }

  static async runPython(action, args = [], timeoutMs = 60000) {
    // 1. In containerized production or when AI_SERVICE_URL is reachable, delegate via HTTP
    const aiServiceUrl = process.env.AI_SERVICE_URL || 'https://pranav722-frontwing-ai-services.hf.space';
    try {
      if (action === 'available_years') {
        const res = await fetchAI(`${aiServiceUrl}/ghost-battle/available-years`, { headers: { 'User-Agent': 'FrontWing-Backend/1.0' }, signal: AbortSignal.timeout(timeoutMs) });
        if (res.ok) return await res.json();
      } else if (action === 'available_gps') {
        const year = args[0] || new Date().getUTCFullYear();
        const res = await fetchAI(`${aiServiceUrl}/ghost-battle/available-gps?year=${year}`, { headers: { 'User-Agent': 'FrontWing-Backend/1.0' }, signal: AbortSignal.timeout(timeoutMs) });
        if (res.ok) return await res.json();
      } else if (action === 'drivers_teams') {
        const sessionId = args[0];
        if (!sessionId) throw new Error('Select a race to load its entrants.');
        const res = await fetchAI(`${aiServiceUrl}/ghost-battle/drivers-teams?session_id=${sessionId}`, { headers: { 'User-Agent': 'FrontWing-Backend/1.0' }, signal: AbortSignal.timeout(timeoutMs) });
        if (res.ok) return await res.json();
      } else if (action === 'ghost_battle_data') {
        let payload;
        try {
          payload = typeof args[0] === 'string' && args[0].startsWith('{')
            ? JSON.parse(args[0])
            : { session_id: args[0], driver_ids: Array.isArray(args[1]) ? args[1] : (args[1]?.split(',') || []) };
        } catch {
          payload = { session_id: args[0], driver_ids: Array.isArray(args[1]) ? args[1] : (args[1]?.split(',') || []) };
        }
        const res = await fetchAI(`${aiServiceUrl}/ghost-battle/data`, {
          method: 'POST',
          headers: { 
            'Content-Type': 'application/json',
            'User-Agent': 'FrontWing-Backend/1.0'
          },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(timeoutMs)
        });
        if (res.ok) return await res.json();
        if ([422, 503].includes(res.status)) {
          const { detail } = await res.json().catch(() => ({}));
          throw Object.assign(new Error(typeof detail === 'string' ? detail : 'Replay data unavailable'), { status: res.status });
        }
        const errText = 'Replay service unavailable';
        console.error(`[GhostBattleService] AI service /ghost-battle/data HTTP ${res.status}:`, errText);
        if (process.env.NODE_ENV === 'production' || !require('fs').existsSync(this.getPythonEnvironment().pythonExe)) {
          throw new Error(`AI Service Error (${res.status}): ${errText}`);
        }
      }
    } catch (httpErr) {
      if (httpErr.status) throw httpErr;
      if (process.env.NODE_ENV === 'production' || !require('fs').existsSync(this.getPythonEnvironment().pythonExe)) {
        throw httpErr;
      }
      // If HTTP fails and in local dev with python available, fall through to CLI execution below
    }

    // 2. Fallback to local python CLI execution if available
    const { projectRoot, pythonExe } = this.getPythonEnvironment();
    
    return new Promise((resolve, reject) => {
      execFile(pythonExe, ['-m', 'app.services.ghost_battle_service', action, ...args], { cwd: path.join(projectRoot, 'ai_services'), timeout: timeoutMs, maxBuffer: 1024 * 1024 * 30 }, (error, stdout, stderr) => {
        if (error) {
          console.error(`[GhostBattleService] Python execution error for ${action}:`, error.message);
          return reject(error);
        }
        
        try {
          const jsonStart = stdout.indexOf('{');
          const jsonEnd = stdout.lastIndexOf('}');
          if (jsonStart !== -1 && jsonEnd !== -1) {
            const parsed = JSON.parse(stdout.slice(jsonStart, jsonEnd + 1));
            if (parsed.status === 'error') {
              return reject(new Error(parsed.message || 'Python service error'));
            }
            return resolve(parsed);
          }
          reject(new Error('No valid JSON returned from Ghost Battle Python service'));
        } catch (parseErr) {
          console.error('[GhostBattleService] JSON parse error:', parseErr.message, stdout.slice(0, 300));
          reject(parseErr);
        }
      });
    });
  }

  /**
   * 1. GET /ghost-battle/available-years
   */
  static async getAvailableYears() {
    const cacheKey = 'cache:ghost:v3:years';
    try {
      if (redisClient.isOpen) {
        const cached = await redisClient.get(cacheKey);
        if (cached) return JSON.parse(cached);
      }
    } catch (err) {
      console.warn('[GhostBattleService] Redis lookup warning:', err.message);
    }

    const data = await this.runPython('available_years', [], 20000);
    
    if (redisClient.isOpen && data && data.years) {
      try {
        await redisClient.setEx(cacheKey, CURRENT_TTL, JSON.stringify(data));
      } catch {}
    }
    return data;
  }

  /**
   * 2. GET /ghost-battle/available-gps?year=X
   */
  static async getAvailableGPs(year) {
    const y = Number(year) || new Date().getUTCFullYear();
    const cacheKey = `cache:ghost:v3:gps:${y}`;
    try {
      if (redisClient.isOpen) {
        const cached = await redisClient.get(cacheKey);
        if (cached) return JSON.parse(cached);
      }
    } catch (err) {
      console.warn('[GhostBattleService] Redis lookup warning:', err.message);
    }

    const data = await this.runPython('available_gps', [y.toString()], 25000);
    
    if (redisClient.isOpen && data && data.gps) {
      try {
        await redisClient.setEx(cacheKey, cacheTTL(y), JSON.stringify(data));
      } catch {}
    }
    return data;
  }

  /**
   * 3. GET /ghost-battle/drivers-teams?session_id=X
   */
  static async getDriversAndTeams(sessionId) {
    if (!sessionId) throw new Error('session_id is required');
    const revision = await CacheService.revision(sessionId);
    const cacheKey = `cache:ghost:v3:roster:${sessionId}:${revision}`;
    try {
      if (revision !== null && redisClient.isReady) {
        const cached = await redisClient.get(cacheKey);
        if (cached) return JSON.parse(cached);
      }
    } catch (err) {
      console.warn('[GhostBattleService] Redis lookup warning:', err.message);
    }

    const data = await this.runPython('drivers_teams', [sessionId], 30000);
    
    if (redisClient.isOpen && data && data.teams) {
      try {
        await redisClient.setEx(cacheKey, cacheTTL(sessionId.slice(0, 4)), JSON.stringify(data));
      } catch {}
    }
    return data;
  }

  /**
   * 4. POST /ghost-battle/data
   * Enforces min 2 / max 22 driver selection server-side.
   */
  static async publishLatestReplay() {
    const { rows: [race] } = await pool.query(`SELECT p.session_id,h.last_race_results AS classification
      FROM hero_content h JOIN published_race_sync p ON
      p.season=(h.last_race_results->>'season')::int AND p.round=(h.last_race_results->>'round_number')::int
      WHERE h.id='current'`);
    if (!race) {
      const { rows: [hero] } = await pool.query("SELECT last_race_results IS NULL AS awaiting FROM hero_content WHERE id='current'");
      if (hero?.awaiting) return {status: 'awaiting_classification'};
      throw new Error('Latest race timing has not yet been published');
    }
    const codes = race.classification.podium.slice(0, 2).map(driver => driver.code).sort();
    const data = await this.runPython('ghost_battle_data', [race.session_id, codes.join(',')], 140000);
    if (data.session_id !== race.session_id || codes.length !== 2 ||
        !codes.every(code => data.drivers?.some(d => d.code === code && d.telemetry?.length >= 10))) {
      throw new Error('Default replay is awaiting complete measured laps');
    }
    await pool.query(`INSERT INTO published_race_replays(session_id,driver_codes,payload) VALUES ($1,$2,$3)
      ON CONFLICT(session_id) DO UPDATE SET driver_codes=excluded.driver_codes,payload=excluded.payload,checked_at=now()`,
      [race.session_id,codes,data]);
    return {status: 'published',session_id: race.session_id,driver_codes:codes};
  }

  static async getGhostBattleData(sessionId, driverIds) {
    if (!sessionId) {
      const err = new Error('session_id is required');
      err.status = 400;
      throw err;
    }

    if (!Array.isArray(driverIds) || driverIds.length < 2 || driverIds.length > 22) {
      const err = new Error(`Invalid driver selection: Minimum 2 and maximum 22 drivers required (received ${Array.isArray(driverIds) ? driverIds.length : 0}).`);
      err.status = 400;
      throw err;
    }

    // Clean and sort driver IDs for consistent cache key
    const cleanedDrivers = driverIds.map(d => String(d).trim().toUpperCase()).sort();
    const { rows: [published] } = await pool.query(
      'SELECT payload, checked_at FROM published_race_replays WHERE session_id=$1 AND driver_codes=$2::text[]',
      [sessionId, cleanedDrivers]);
    if (published) return { ...published.payload, published_at: published.checked_at };
    const revision = await CacheService.revision(sessionId);
    const hashKey = `${sessionId}:${revision}:${cleanedDrivers.join(',')}`;
    const cacheKey = `cache:ghost:v3:data:${hashKey}`;

    try {
      if (revision !== null && redisClient.isReady) {
        const cached = await redisClient.get(cacheKey);
        if (cached) return JSON.parse(cached);
      }
    } catch (err) {
      console.warn('[GhostBattleService] Redis lookup warning:', err.message);
    }

    const data = await this.runPython('ghost_battle_data', [sessionId, cleanedDrivers.join(',')], 150000);

    if (redisClient.isOpen && data && data.drivers) {
      try {
        await redisClient.setEx(cacheKey, cacheTTL(sessionId.slice(0, 4)), JSON.stringify(data));
      } catch {}
    }
    return data;
  }
}

module.exports = { GhostBattleService };
