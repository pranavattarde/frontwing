const { createPublicKey } = require('node:crypto');
const jwt = require('jsonwebtoken');

const issuer = 'https://token.actions.githubusercontent.com';
const workflow = 'pranavattarde/frontwing/.github/workflows/daily-refresh.yml@refs/heads/main';
let keySet;
let expires = 0;

async function requireMaintenance(req, res, next) {
  try {
    const token = req.get('authorization')?.match(/^Bearer (\S+)$/)?.[1];
    const header = token && jwt.decode(token, { complete: true })?.header;
    if (header?.alg !== 'RS256' || !header.kid) throw new Error();
    if (!keySet || Date.now() >= expires) {
      const response = await fetch(issuer + '/.well-known/jwks', { signal: AbortSignal.timeout(5000) });
      if (!response.ok) throw new Error();
      keySet = (await response.json()).keys;
      expires = Date.now() + 60000;
    }
    const key = keySet.find(candidate => candidate.kid === header.kid);
    if (!key) throw new Error();
    const claims = jwt.verify(token, createPublicKey({ key, format: 'jwk' }), {
      issuer, audience: 'frontwing-maintenance', algorithms: ['RS256'], maxAge: '10m'
    });
    if (claims.repository_id !== '1275374351' || claims.ref !== 'refs/heads/main' ||
        claims.workflow_ref?.toLowerCase() !== workflow ||
        !['schedule', 'workflow_dispatch'].includes(claims.event_name)) throw new Error();
    next();
  } catch {
    res.status(403).json({ error: 'Maintenance authorization required' });
  }
}

module.exports = { requireMaintenance };
