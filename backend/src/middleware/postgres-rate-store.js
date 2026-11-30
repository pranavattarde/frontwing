const { createHash } = require('node:crypto');
const { pool } = require('../config/db');

class PostgresRateStore {
  constructor(prefix) { this.prefix = prefix; }
  init(options) { this.windowMs = options.windowMs; }
  bucket(key) {
    return this.prefix + ':' + createHash('sha256').update(key).digest('hex');
  }
  async increment(key) {
    const { rows } = await pool.query(`INSERT INTO request_budgets(bucket,hits,expires_at)
      VALUES($1,1,now()+$2::int*interval '1 millisecond')
      ON CONFLICT(bucket) DO UPDATE SET
        hits=CASE WHEN request_budgets.expires_at <= now() THEN 1 ELSE request_budgets.hits+1 END,
        expires_at=CASE WHEN request_budgets.expires_at <= now() THEN excluded.expires_at ELSE request_budgets.expires_at END
      RETURNING hits,expires_at`, [this.bucket(key), this.windowMs]);
    return { totalHits: rows[0].hits, resetTime: rows[0].expires_at };
  }
  async decrement(key) {
    await pool.query('UPDATE request_budgets SET hits=greatest(hits-1,0) WHERE bucket=$1', [this.bucket(key)]);
  }
  async resetKey(key) { await pool.query('DELETE FROM request_budgets WHERE bucket=$1', [this.bucket(key)]); }
}
module.exports = { PostgresRateStore };
