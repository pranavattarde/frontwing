from contextlib import contextmanager
from contextvars import ContextVar
from threading import Lock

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
    conn = _pool.getconn()
    token = _transaction.set(conn)
    try:
        yield conn
        if conn.get_transaction_status() == TRANSACTION_STATUS_INERROR:
            raise DatabaseError("Session transaction aborted")
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        _transaction.reset(token)
        _pool.putconn(conn, close=bool(conn.closed))


def execute_query(query: str, params=None, fetch: bool = False):
    with transaction() as conn, conn.cursor(cursor_factory=RealDictCursor) as cur:
        cur.execute(query, params)
        return cur.fetchall() if fetch else None

def write_rows(query, rows):
    with transaction() as conn, conn.cursor() as cursor:
        execute_values(cursor, query, rows, page_size=100)


redis_pool = redis.ConnectionPool.from_url(REDIS_URL, decode_responses=True, socket_connect_timeout=2, socket_timeout=2)
redis_client = redis.Redis(connection_pool=redis_pool)
