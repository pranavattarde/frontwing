const express = require('express');
const cors = require('cors');
const http = require('http');
const { WebSocketServer } = require('ws');
const dotenv = require('dotenv');
const { pool } = require('./config/db');
const { connectRedis, redisClient } = require('./config/redis');
const authRoutes = require('./routes/auth.routes');
const historyRoutes = require('./routes/history.routes');
const engineerRoutes = require('./routes/engineer.routes');
const strategyRoutes = require('./routes/strategy.routes');
const sessionRoutes = require('./routes/session.routes');
const ghostBattleRoutes = require('./routes/ghost_battle.routes');

const path = require('path');

// Load environment variables
dotenv.config({ path: path.resolve(__dirname, '../.env') });
dotenv.config();

const app = express();
if (process.env.RENDER === 'true' || process.env.TRUST_PROXY_HOPS === '1') app.set('trust proxy', 1);
const port = process.env.PORT || 5000;

const { generalLimiter } = require('./middleware/rate_limit.middleware');

// Production & Development CORS Configuration
const defaultOrigins = [
  'http://localhost:5173',
  'http://localhost:3000',
  'http://127.0.0.1:5173',
  'http://127.0.0.1:3000',
  'https://frontwing.pancred.space',
  'https://frontwing.pranavattarde.in',
  'http://frontwing.pancred.space'
];

// Support ALLOWED_ORIGINS, FRONTEND_URL, and CLIENT_URL environment variables
const rawConfigured = [
  process.env.ALLOWED_ORIGINS,
  process.env.FRONTEND_URL,
  process.env.CLIENT_URL
]
  .filter(Boolean)
  .join(',');

const configuredOrigins = rawConfigured
  ? rawConfigured.split(',').map(o => o.trim()).filter(Boolean)
  : [];

// Automatically normalize protocols and strip trailing slashes (e.g. "frontwing.pancred.space")
const normalizedOrigins = [];
for (const origin of [...defaultOrigins, ...configuredOrigins]) {
  if (!origin) continue;
  const clean = origin.replace(/\/$/, '');
  if (clean.startsWith('http://') || clean.startsWith('https://')) {
    normalizedOrigins.push(clean);
  } else {
    normalizedOrigins.push(`https://${clean}`);
    normalizedOrigins.push(`http://${clean}`);
  }
}

const allowedOrigins = [...new Set(normalizedOrigins)];

const corsOptions = {
  origin: (origin, callback) => {
    // Allow non-browser requests with no origin (e.g. curl, server-to-server, health probes)
    if (!origin) return callback(null, true);

    const cleanOrigin = origin.replace(/\/$/, '');

    const isLocal = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(cleanOrigin);

    if (allowedOrigins.includes(cleanOrigin) || (process.env.NODE_ENV !== 'production' && isLocal)) {
      return callback(null, true);
    }

    return callback(new Error(`Origin ${origin} not allowed by CORS policy`));
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'Prefer'],
  optionsSuccessStatus: 204
};

// Enable CORS with restricted origin verification and preflight handling
app.use(cors(corsOptions));
app.options('*', cors(corsOptions));

// JSON parsing with strict 1MB body limit to prevent memory exhaustion attacks
app.use(express.json({ limit: '1mb' }));

// Middleware to catch malformed JSON payloads and return a clean 400 Bad Request
app.use((err, req, res, next) => {
  if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
    return res.status(400).json({ error: 'Malformed JSON payload in request body' });
  }
  next(err);
});

// Infrastructure probes must never keep a sleeping database awake.
app.get(['/live', '/health'], (_req, res) => res.json({
  live: true, status: 'healthy', service: 'frontwing-backend',
  release: process.env.RENDER_GIT_COMMIT || process.env.RELEASE_SHA || null
}));

// A cold boot during a database suspension must still pass liveness. Gate all
// other traffic until startup migrations have committed, including /ready.
let ensureStorage;
app.use(async (_req, res, next) => {
  if (!ensureStorage) return next();
  try {
    if (await ensureStorage()) return next();
    return res.status(503).set('Retry-After', '30').json({ status: 'unhealthy', error: 'Storage unavailable' });
  } catch (error) { return next(error); }
});

app.get('/ready', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    // Ping PostgreSQL
    await pool.query('SELECT state, priced_answers FROM investigation_job_metrics LIMIT 0');
    const dbStatus = 'connected';
    
    // Ping Redis
    const redisStatus = redisClient.isReady ? 'connected' : 'disconnected';
    
    res.json({
      status: 'healthy',
      database: dbStatus,
      redis: redisStatus,
      service: 'frontwing-backend',
      release: process.env.RENDER_GIT_COMMIT || process.env.RELEASE_SHA || null
    });
  } catch (error) {
    res.status(503).json({
      status: 'unhealthy',
      error: process.env.NODE_ENV === 'production' ? 'Database connection check failed' : error.message
    });
  }
});

app.use(generalLimiter);

const { authenticateJWT } = require('./middleware/auth.middleware');
const { AuthController } = require('./controllers/auth.controller');
const { HistoryController } = require('./controllers/history.controller');
const { HeroController } = require('./controllers/hero.controller');
const { HeroService } = require('./services/hero.service');
const { EditorialController } = require('./controllers/editorial.controller');
const { EditorialService } = require('./services/editorial.service');

const { currentJob, getJob, startWorker } = require('./services/investigation-jobs');
app.get(['/api/jobs/current', '/jobs/current'], authenticateJWT, currentJob);
app.get(['/api/jobs/:id', '/jobs/:id'], authenticateJWT, getJob);

// Register Core Backend Foundation API Routes
app.use('/api/auth', authRoutes);
app.use('/auth', authRoutes);
app.get('/me', authenticateJWT, AuthController.me);
app.get('/auth/me', authenticateJWT, AuthController.me);

app.use('/api/history', historyRoutes);
app.use('/history', historyRoutes);
app.get('/bookmarks', authenticateJWT, HistoryController.getHistory);
app.post('/save/:id', authenticateJWT, HistoryController.toggleSave);
app.delete('/delete/:id', authenticateJWT, HistoryController.deleteHistory);

app.use('/api/engineer', engineerRoutes);
app.use('/engineer', engineerRoutes);

app.use('/api/strategy', strategyRoutes);
app.use('/strategy', strategyRoutes);

// Dedicated 3D Ghost Battle routes guarded by authenticateJWT
app.use('/api/ghost-battle', ghostBattleRoutes);
app.use('/ghost-battle', ghostBattleRoutes);

app.use('/api/sessions', require('./routes/race-evidence.routes'));
app.use('/api/sessions', sessionRoutes);
app.use('/sessions', sessionRoutes);

const { requireMaintenance } = require('./middleware/maintenance');
const { fetchAI } = require('./services/ai-client');
const { GhostBattleService } = require('./services/ghost_battle.service');
const { invalidatePublic } = require('./services/publications');

app.post('/api/ghost-battle/refresh-latest', requireMaintenance, async (_req, res, next) => {
  try { return res.json(await GhostBattleService.publishLatestReplay()); }
  catch (error) { next(error); }
});

app.post('/api/sessions/sync-latest', requireMaintenance, async (_req, res, next) => {
  try {
    const base = process.env.AI_SERVICE_URL || 'https://pranav722-frontwing-ai-services.hf.space';
    const reply = await fetchAI(base + '/sessions/sync-latest', { method: 'POST', signal: AbortSignal.timeout(150000) });
    if (!reply.ok) return res.status(503).json({ error: 'Published timing could not be synchronized' });
    const data = await reply.json();
    if (data.status === 'published') {
      await Promise.all([invalidatePublic(), GhostBattleService.invalidateSession(data.session_id)]);
    }
    return res.json(data);
  } catch (error) { next(error); }
});

// Live Hero Schedule & Editorial Pipelines (Fixes T & V)
app.get(['/api/hero/current', '/hero/current'], HeroController.getCurrent);
app.post(['/api/hero/refresh', '/hero/refresh'], requireMaintenance, HeroController.refresh);

app.get(['/api/editorial/current', '/editorial/current'], EditorialController.getCurrent);
app.post(['/api/editorial/refresh', '/editorial/refresh'], requireMaintenance, EditorialController.refresh);

// Global safe error handling middleware (prevents leaking internal stack traces / SQL errors)
app.use((err, req, res, _next) => {
  console.error('[Global Error Handler] Unhandled exception:', err.stack || err);

  if (err.message && err.message.includes('not allowed by CORS policy')) {
    return res.status(403).json({ error: 'CORS policy violation: origin not allowed' });
  }

  const statusCode = err.status || err.statusCode || 500;
  const isProd = process.env.NODE_ENV === 'production';

  // In production, mask 500 server errors with generic safe message
  const safeMessage = statusCode >= 500 && isProd
    ? 'An internal server error occurred. Please try again later.'
    : (err.message || 'Internal server error');

  return res.status(statusCode).json({
    error: safeMessage,
    status: statusCode
  });
});

// Create HTTP server
const server = http.createServer(app);

// Initialize WebSocket Server
const wss = new WebSocketServer({ server });

wss.on('connection', (ws) => {
  console.log('[WebSocket] Client connected to FrontWing server');
  
  ws.on('message', (message) => {
    // Echo for basic verification
    ws.send(JSON.stringify({ event: 'echo', data: message.toString() }));
  });
  
  ws.on('close', () => {
    console.log('[WebSocket] Client disconnected');
  });
});

const { runDatabaseMigrations, storageGate } = require('./services/migration.service');

function startJobs() {
  startWorker(require('./services/investigation.service').investigate);
  // Production uses the signed publisher in daily-refresh.yml as its only clock.
  const hosted = process.env.RENDER === 'true' || process.env.NODE_ENV === 'production';
  if ((process.env.IN_PROCESS_REFRESH ?? String(!hosted)) === 'true') {
    HeroService.startScheduledJob();
    EditorialService.startScheduledJob();
  }

}

async function startServer() {
  try {
    await connectRedis();
  } catch (redisErr) {
    console.warn('[Server] Redis connection unavailable (offline mode):', redisErr.message);
  }
  ensureStorage = storageGate(runDatabaseMigrations, startJobs);
  if (!await ensureStorage()) console.warn('[Server] Waiting for database availability.');
  server.listen(port, () => {
    console.log(`[Server] FrontWing Backend server listening on port ${port}`);
    console.log(`[Server] WebSockets enabled on ws://localhost:${port}`);
  });
}

if (require.main === module) {
  startServer();
}

module.exports = { app, server, startServer };
