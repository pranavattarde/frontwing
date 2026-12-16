const { createClient } = require('redis');
const dotenv = require('dotenv');

dotenv.config();

const redisUrl = process.env.REDIS_URL || 'redis://localhost:6379';

const redisClient = createClient({
  url: redisUrl,
  // Let callers fall back immediately instead of replaying queued writes after recovery.
  disableOfflineQueue: true,
  socket: {
    connectTimeout: 3000,
    reconnectStrategy: process.env.REDIS_URL
      ? retries => Math.min(60000, 500 * (2 ** Math.min(retries, 7)))
      : false
  }
});

redisClient.on('connect', () => {
  console.log('[Redis] Client connecting to Redis...');
});

redisClient.on('ready', () => {
  console.log('[Redis] Client ready and connected');
});

let lastLoggedErrorTime = 0;
redisClient.on('error', (err) => {
  const now = Date.now();
  if (now - lastLoggedErrorTime > 10000) { // Log at most once every 10 seconds
    console.error('[Redis] Connection error (throttled):', err.message || err);
    lastLoggedErrorTime = now;
  }
});

async function connectRedis() {
  if (redisClient.isOpen) return;
  // Configured clients keep reconnecting in the background. Startup must be bounded.
  let timer;
  try {
    await Promise.race([
      redisClient.connect(),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('Redis connection timed out')), 3500);
      })
    ]);
  } finally {
    clearTimeout(timer);
  }
}

module.exports = {
  redisClient,
  connectRedis
};
