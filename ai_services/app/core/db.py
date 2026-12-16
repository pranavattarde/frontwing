from contextlib import contextmanager
from contextvars import ContextVar
from threading import Lock
from time import monotonic
from weakref import WeakKeyDictionary

import redis
from psycopg2.extensions import TRANSACTION_STATUS_INERROR
from psycopg2 import DatabaseError
from psycopg2.extras import RealDictCursor, execute_values
from psycopg2.pool import ThreadedConnectionPool

from app.core.config import settings

DATABASE_URL = settings.DATABASE_URL
REDIS_URL = settings.REDIS_URL

_pool = None
_pool_lock = Lock()
_transaction = ContextVar("db_transaction", default=None)
_callbacks = ContextVar("db_after_commit", default=None)
_released = WeakKeyDictionary()


def after_commit(callback):
    """Register one wake per transaction, including work in nested helpers."""
    pending = _callbacks.get()
    if pending is None:
        callback()
    else:
        pending[callback] = None


def _checkout(pool):
    # A sleeping server can close an idle connection before libpq notices.
    # Reconnect on demand, without keepalive queries or replaying any writes.
    conn = pool.getconn()
    with _pool_lock:
        last = _released.pop(conn, None)
    if conn.closed or (last is not None and monotonic() - last >= 120):
        pool.putconn(conn, close=True)
        conn = pool.getconn()
    return conn


@contextmanager
def transaction(*, independent=False):
    """Allow a collector to commit a session atomically on one pooled connection."""
    global _pool
    active = _transaction.get()
    if active is not None and not independent:
        yield active
        return
    with _pool_lock:
        if _pool is None:
            _pool = ThreadedConnectionPool(1, 12, DATABASE_URL, connect_timeout=5)
    conn = _checkout(_pool)
    token = _transaction.set(conn)
    pending = {}
    callbacks_token = _callbacks.set(pending)
    try:
        yield conn
        if conn.get_transaction_status() == TRANSACTION_STATUS_INERROR:
            raise DatabaseError("Session transaction aborted")
        conn.commit()
    except Exception:
        if not conn.closed:
            conn.rollback()
        raise
    finally:
        _callbacks.reset(callbacks_token)
        _transaction.reset(token)
        with _pool_lock:
            _released[conn] = monotonic()
        _pool.putconn(conn, close=bool(conn.closed))
    for callback in pending:
        callback()


def execute_query(query: str, params=None, fetch: bool = False):
    with transaction() as conn, conn.cursor(cursor_factory=RealDictCursor) as cur:
        cur.execute(query, params)
        return cur.fetchall() if fetch else None

def write_rows(query, rows):
    with transaction() as conn, conn.cursor() as cursor:
        execute_values(cursor, query, rows, page_size=500)


redis_pool = redis.ConnectionPool.from_url(REDIS_URL, decode_responses=True, socket_connect_timeout=2, socket_timeout=2)
redis_client = redis.Redis(connection_pool=redis_pool)
