const { createHmac, createHash } = require('node:crypto');
const { pool } = require('../config/db');

async function fetchAI(url, options = {}) {
  const target = new URL(url);
  const issued = String(Math.floor(Date.now() / 1000));
  const { rows } = await pool.query('SELECT signing_key FROM gateway_identity WHERE singleton');
  const bodyHash = createHash('sha256').update(options.body || '').digest('hex');
  const payload = [options.method || 'GET', target.pathname + target.search, bodyHash, issued].join('\n');
  const signature = createHmac('sha256', rows[0].signing_key).update(payload).digest('hex');
  return fetch(target.href, { ...options, redirect: 'error', headers: {
    ...options.headers, 'X-FrontWing-Time': issued, 'X-FrontWing-Signature': signature
  } });
}

module.exports = { fetchAI };
