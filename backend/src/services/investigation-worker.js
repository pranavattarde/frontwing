const { randomUUID } = require('node:crypto');

const channel = 'frontwing:investigations:wake:v1';
const publisher = randomUUID();

// Redis carries only a wake signal. PostgreSQL still owns jobs, ordering and leases.
function startWorker({ redis, run, nextDelay, schedule = setTimeout, cancel = clearTimeout }) {
  let timer = null;
  let stopped = false;
  let running = false;
  let pending = false;
  let failures = 0;
  let subscriber;

  function arm(delay) {
    if (timer !== null) cancel(timer);
    timer = schedule(() => {
      timer = null;
      void check(false);
    }, delay);
    timer.unref?.();
  }

  function wake() {
    if (stopped) return;
    if (running) pending = true;
    else arm(0);
  }

  async function check(startup) {
    if (stopped) return;
    running = true;
    let delay;
    try {
      // On startup, one read recovers interrupted jobs. A completely empty
      // queue has no timer, including when Redis is unavailable.
      if (!startup) {
        while (!stopped && await run()) {
          // Keep draining eligible jobs. SKIP LOCKED protects other workers.
        }
      }
      delay = await nextDelay();
      failures = 0;
    } catch (error) {
      console.error('[InvestigationWorker]', error.name, error.code);
      delay = Math.min(3600000, 5000 * (4 ** failures++));
    } finally {
      running = false;
      if (!stopped && (pending || delay != null)) arm(pending ? 0 : delay);
      pending = false;
    }
  }

  function listen() {
    if (stopped || subscriber) return;
    // node-redis duplicates the socket options and resubscribes on reconnect.
    subscriber = redis.duplicate();
    subscriber.on('error', () => {}); // Local wake and lease recovery stay active.
    void subscriber.connect().then(() => {
      if (!stopped) return subscriber.subscribe(channel, (origin) => {
        if (origin !== publisher) wake();
      });
    }).catch(() => {});
  }
  if (redis.isReady) listen();
  else redis.once?.('ready', listen);
  void check(true);
  return {
    notify() {
      wake();
      if (!stopped && redis.isReady) {
        void redis.publish(channel, publisher).catch(() => {});
      }
    },
    stop() {
      stopped = true;
      redis.off?.('ready', listen);
      if (timer !== null) cancel(timer);
      if (subscriber?.isOpen) void subscriber.disconnect().catch(() => {});
    }
  };
}

module.exports = { startWorker };
