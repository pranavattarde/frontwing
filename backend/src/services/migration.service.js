const fs = require('node:fs/promises');
const path = require('node:path');
const { pool } = require('../config/db');

const directory = path.resolve(__dirname, '../../database/migrations');
async function runDatabaseMigrations() {
  const files = (await fs.readdir(directory)).filter(file => file.endsWith('.sql')).sort();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT pg_advisory_xact_lock(hashtext('frontwing-schema'))");
    await client.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz DEFAULT now())');
    const {rows} = await client.query('SELECT name FROM schema_migrations');
    const applied = new Set(rows.map(row => row.name));
    for (const file of files) {
      if (applied.has(file)) continue;
      await client.query(await fs.readFile(path.join(directory,file),'utf8'));
      await client.query('INSERT INTO schema_migrations(name) VALUES ($1)', [file]);
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
// Retry connection failures only on demand. Invalid migrations must still fail
// deployment rather than starting a worker against an incompatible schema.
function storageGate(migrate, startJobs, now = Date.now) {
  let ready = false, pending, retryAt = 0;
  return async function ensureStorage() {
    if (ready) return true;
    if (pending) return pending;
    if (retryAt > now()) return false;
    pending = (async () => {
      try {
        await migrate();
      } catch (error) {
        if (!/^(08|57P0[123]|53300|ECONN|EAI_AGAIN|ENOTFOUND|ETIMEDOUT)/.test(error.code) &&
            !/compute time|quota exceeded|endpoint is disabled|timeout exceeded when trying to connect|connection terminated/i.test(error.message)) throw error;
        retryAt = now() + 30000;
        return false;
      }
      startJobs();
      ready = true;
      return true;
    })().finally(() => { pending = undefined; });
    return pending;
  };
}
module.exports = {runDatabaseMigrations, storageGate};
