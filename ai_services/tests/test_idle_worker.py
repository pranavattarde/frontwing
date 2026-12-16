from threading import Event
from unittest.mock import Mock

import pytest

from app.core import db
from app.ingestion import jobs
from app.ingestion.worker import TelemetryWorker


def test_outer_commit_notifies_once_and_rollback_never_notifies(monkeypatch):
    conn = Mock(closed=False)
    pool = Mock()
    pool.getconn.return_value = conn
    monkeypatch.setattr(db, "_pool", pool)
    worker = Mock()
    monkeypatch.setattr(jobs, "_worker", worker)
    monkeypatch.setattr(jobs, "execute_query", lambda *a, **kw: [{"status": "in_progress"}])
    with db.transaction():
        jobs.start_async_backfill("first")
        jobs.start_async_backfill("second")
        worker.notify.assert_not_called()
    conn.commit.assert_called_once()
    worker.notify.assert_called_once()
    with pytest.raises(ValueError):
        with db.transaction():
            jobs.start_async_backfill("first")
            raise ValueError("rollback")
    worker.notify.assert_called_once()
    conn.rollback.assert_called_once()


def test_idle_checkout_drops_stale_socket_before_work(monkeypatch):
    old, new = Mock(closed=False), Mock(closed=False)
    db._released[old] = 10
    monkeypatch.setattr(db, "monotonic", lambda: 155)
    pool = Mock()
    pool.getconn.side_effect = [old, new]
    assert db._checkout(pool) is new
    pool.putconn.assert_called_once_with(old, close=True)
    old.cursor.assert_not_called()


def test_worker_waits_without_polling_and_recovers_timed_leases():
    delays = iter([230.1, 12.3, None])
    run = Mock(side_effect=[True, False, False])
    worker = TelemetryWorker(run, lambda: next(delays))
    waits = []

    def wait(delay):
        waits.append(delay)
        if delay is None:
            worker.stop.set()

    worker.wake.wait = wait
    worker.drain()
    assert waits == [230.1, 12.3, None]
    assert run.call_count == 3


def test_enqueue_during_drain_wakes_worker_without_redis():
    claimed = Event()
    sleeping = Event()

    def run():
        claimed.set()
        return False

    def empty():
        sleeping.set()
        return None

    worker = TelemetryWorker(run, empty)
    worker.start()
    try:
        assert sleeping.wait(2)
        assert not claimed.is_set()
        worker.notify()
        assert claimed.wait(2)
    finally:
        worker.stop.set()
        worker.wake.set()
        worker.thread.join(2)
    assert not worker.thread.is_alive()
