"""Wake local and peer telemetry workers without keeping PostgreSQL online."""
import threading
from uuid import uuid4

from redis import Redis
from redis.backoff import NoBackoff
from redis.retry import Retry

from app.core.logger import logger

CHANNEL = "frontwing:telemetry:wake:v1"


class TelemetryWorker:
    def __init__(self, run, next_delay, redis_url=None):
        self.run = run
        self.next_delay = next_delay
        self.wake = threading.Event()
        self.stop = threading.Event()
        self.origin = str(uuid4())
        self.thread = threading.Thread(target=self.drain, name="telemetry-worker", daemon=True)
        self.redis_url = redis_url
        self.outbound = threading.Event()

    def start(self):
        self.thread.start()
        if self.redis_url:
            threading.Thread(target=self.listen, name="telemetry-subscribe", daemon=True).start()
            threading.Thread(target=self.publish, name="telemetry-publish", daemon=True).start()

    def notify(self):
        self.wake.set()
        if self.redis_url:
            self.outbound.set()

    def publish(self):
        # Coalesce concurrent enqueues. Never send user data or wait for Redis
        # in the request or collection threads.
        with Redis.from_url(self.redis_url, socket_connect_timeout=2, socket_timeout=2,
                            retry=Retry(NoBackoff(), 0)) as client:
            while self.outbound.wait():
                self.outbound.clear()
                if self.stop.is_set():
                    return
                try:
                    client.publish(CHANNEL, self.origin)
                except Exception as exc:
                    logger.warning("Peer notification failed (%s), processing locally", type(exc).__name__)

    def listen(self):
        delay = 5
        while not self.stop.is_set():
            try:
                with Redis.from_url(self.redis_url, decode_responses=True, socket_connect_timeout=2,
                                    socket_timeout=None, socket_keepalive=True) as client:
                    with client.pubsub() as subscription:
                        subscription.subscribe(CHANNEL)
                        for message in subscription.listen():
                            if self.stop.is_set():
                                return
                            if message["type"] == "message":
                                delay = 5
                                if message["data"] != self.origin:
                                    self.wake.set()
            except Exception as exc:
                logger.warning("Telemetry subscriber unavailable (%s)", type(exc).__name__)
            self.stop.wait(delay)
            delay = min(600, delay * 2)

    def drain(self):
        startup = True
        backoff = 5
        while not self.stop.is_set():
            self.wake.clear()
            try:
                # One startup read covers interrupted work. Empty queues leave
                # the next wait unbounded, even if Redis is offline.
                if not startup:
                    while not self.stop.is_set() and self.run():
                        pass
                delay = self.next_delay()
                startup = False
                backoff = 5
            except Exception as exc:
                logger.warning("[Backfill] Worker unavailable (%s)", type(exc).__name__)
                delay = backoff
                backoff = min(3600, backoff * 4)
            if not self.stop.is_set():
                # A submission during the final read is already signalled.
                self.wake.wait(delay)
