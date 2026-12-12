"""A small compressed cache and bounded single-flight queue for race replay windows."""

from base64 import b64encode, b64decode
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor, TimeoutError
from hashlib import sha256
import gzip
import os
from threading import Lock
from time import monotonic

import orjson
from redis.exceptions import RedisError

from app.core.db import redis_client
from app.services.replay_archive import ArchiveBusy


class ReplayCache:
    """Never hold a web thread, a DB connection or a request queue indefinitely."""

    def __init__(self, workers=2, capacity=80, backlog=8):
        self.workers = ThreadPoolExecutor(workers, thread_name_prefix="race-window")
        self.capacity = capacity
        self.backlog = backlog
        self.lock = Lock()
        self.completed = OrderedDict()
        self.tasks = {}
        self.cooldown = 0

    def _read(self, key):
        if key not in self.completed:
            return None
        expires, value = self.completed.pop(key)
        if expires > monotonic():
            self.completed[key] = (expires, value)
            return value
        return None

    def _store(self, key, value, ttl):
        with self.lock:
            self.completed[key] = (monotonic() + ttl, value)
            while len(self.completed) > self.capacity:
                self.completed.popitem(last=False)

    def _load(self, key, fn, ttl):
        # Shared Redis is optional. The hosting platform may run without it.
        remote = os.environ.get("REDIS_URL") and monotonic() >= self.cooldown
        redis_key = "replay:v1:" + sha256(key.encode()).hexdigest()
        if remote:
            try:
                encoded = redis_client.get(redis_key)
                if encoded:
                    buf = b64decode(encoded, validate=True)
                    orjson.loads(gzip.decompress(buf))
                    self._store(key, buf, min(ttl, 60))
                    return buf
            except (RedisError, ValueError, OSError, EOFError):
                self.cooldown = monotonic() + 60
                remote = False
        result = fn()
        buf = gzip.compress(orjson.dumps(result), compresslevel=2, mtime=0)
        # Never promote a partial response into the longer-lived shared cache.
        partial = result.get("incomplete")
        self._store(key, buf, min(ttl, 90) if partial else ttl)
        if remote and not partial:
            try:
                redis_client.set(redis_key, b64encode(buf).decode("ascii"), ex=ttl)
            except RedisError:
                self.cooldown = monotonic() + 60
        return buf

    def request(self, key, fn, *, ttl, wait=4):
        with self.lock:
            cached = self._read(key)
            if cached is not None:
                return cached
            # Completed failures live briefly so each polling client sees the
            # same error. A retry can take over after the cooldown.
            for k, (task, started) in list(self.tasks.items()):
                if task.done() and (not task.exception() or monotonic() - started > 15):
                    del self.tasks[k]
            if key not in self.tasks:
                if sum(not t.done() for t, _ in self.tasks.values()) >= self.backlog:
                    raise ArchiveBusy("A previous replay is being prepared. Retry shortly.")
                if len(self.tasks) >= self.capacity:
                    for k, (task, _) in list(self.tasks.items()):
                        if task.done():
                            del self.tasks[k]
                            break
                self.tasks[key] = (self.workers.submit(self._load, key, fn, ttl), monotonic())
            task = self.tasks[key][0]
        try:
            return task.result(timeout=wait)
        except TimeoutError:
            if task.done():
                return task.result()
            return None


def unpack(buf):
    return orjson.loads(gzip.decompress(buf))
