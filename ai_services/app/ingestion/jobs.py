"""Durable, session-scoped FastF1 jobs. Each API worker can reclaim an expired lease."""
import threading
import uuid
from app.core.db import execute_query, transaction
from app.core.logger import logger

_stop = threading.Event()
_thread = None


def get_backfill_job(session_id):
    rows = execute_query("""SELECT session_id, CASE WHEN state IN ('queued','running') THEN 'in_progress'
        ELSE state END AS status, progress_pct, stage, error FROM telemetry_jobs WHERE session_id=%s""", (session_id,), fetch=True)
    return dict(rows[0]) if rows else None


def start_async_backfill(session_id, drivers=None):
    requested = sorted({str(driver).lower() for driver in drivers or []})
    with transaction():
        execute_query("""INSERT INTO telemetry_jobs(session_id, required_drivers) VALUES (%s,%s)
            ON CONFLICT(session_id) DO NOTHING""", (session_id, requested))
        execute_query("""UPDATE telemetry_jobs SET state='queued', attempts=0, stage='Queued', progress_pct=0,
            error=NULL, updated_at=now() WHERE session_id=%s AND state IN ('failed','completed')
            AND (NOT required_drivers @> %s::text[] OR updated_at < now()-interval '15 minutes')""", (session_id, requested))
        execute_query("""UPDATE telemetry_jobs SET required_drivers=ARRAY(
            SELECT DISTINCT unnest(required_drivers || %s::text[])) WHERE session_id=%s
            AND NOT required_drivers @> %s::text[]""", (requested, session_id, requested))
    return get_backfill_job(session_id)


def run_one():
    from .fastf1_collector import FastF1Collector
    token = str(uuid.uuid4())
    rows = execute_query("""UPDATE telemetry_jobs SET state='running', lease=%s, attempts=attempts+1,
        lease_until=now()+interval '5 minutes', stage='Fetching session', updated_at=now()
        WHERE session_id=(SELECT session_id FROM telemetry_jobs WHERE state='queued'
        OR (state='running' AND lease_until<now()) ORDER BY updated_at FOR UPDATE SKIP LOCKED LIMIT 1)
        RETURNING session_id, required_drivers, attempts""", (token,), fetch=True)
    if not rows:
        return False
    job = rows[0]
    def progress(pct, stage):
        with transaction(independent=True):
            updated = execute_query("""UPDATE telemetry_jobs SET progress_pct=%s,stage=%s,
                lease_until=now()+interval '5 minutes',updated_at=now() WHERE session_id=%s AND lease=%s
                RETURNING session_id""", (pct, stage, job["session_id"], token), fetch=True)
            if not updated:
                raise RuntimeError("Worker lease expired")
    try:
        if job["attempts"] > 3:
            raise RuntimeError("Worker retry limit reached")
        ok = FastF1Collector().backfill_telemetry(job["session_id"], progress)
        if not ok:
            raise ValueError("Session could not be loaded")
        # Bind the finish transition to the current driver requirements under a row lock.
        with transaction():
            current = execute_query("SELECT required_drivers FROM telemetry_jobs WHERE session_id=%s AND lease=%s FOR UPDATE",
                                    (job["session_id"], token), fetch=True)
            if not current:
                return True
            coverage = execute_query("""SELECT DISTINCT lower(t.driver_id) AS id, lower(d.code) AS code,
                lower(d.last_name) AS surname FROM telemetry_metadata t JOIN drivers d ON d.id=t.driver_id
                WHERE t.session_id=%s AND t.data_points_count>0 AND t.sample_data IS NOT NULL""", (job["session_id"],), fetch=True)
            covered = {name for row in coverage for name in row.values() if name}
            if not covered or not set(current[0]["required_drivers"]).issubset(covered):
                raise ValueError("Requested drivers unavailable")
            execute_query("""UPDATE telemetry_jobs SET state='completed', stage='Telemetry available',
                error=NULL, progress_pct=100, lease=NULL, lease_until=NULL, updated_at=now()
                WHERE session_id=%s AND lease=%s""", (job["session_id"], token))
    except Exception as exc:
        logger.error("[Backfill] Session %s failed (%s)", job["session_id"], type(exc).__name__)
        execute_query("""UPDATE telemetry_jobs SET state='failed', stage='Backfill failed',
            error='Requested telemetry could not be verified', lease=NULL, lease_until=NULL, updated_at=now()
            WHERE session_id=%s AND lease=%s""", (job["session_id"], token))
    return True


def start_worker():
    global _thread
    if _thread and _thread.is_alive():
        return
    def loop():
        while not _stop.is_set():
            try:
                if run_one():
                    continue
            except Exception as exc:
                logger.warning("[Backfill] Worker unavailable (%s)", type(exc).__name__)
            _stop.wait(4)
    _thread = threading.Thread(target=loop, name="telemetry-worker", daemon=True)
    _thread.start()
