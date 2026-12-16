"""Durable, session-scoped FastF1 jobs. Each API worker can reclaim an expired lease."""
import os
import uuid
from app.core.db import after_commit, execute_query, transaction
from app.core.logger import logger
from app.ingestion.worker import TelemetryWorker

_worker = None


def get_backfill_job(session_id):
    rows = execute_query("""SELECT session_id, CASE WHEN state IN ('queued','running') THEN 'in_progress'
        ELSE state END AS status, progress_pct, stage, error FROM telemetry_jobs WHERE session_id=%s""", (session_id,), fetch=True)
    return dict(rows[0]) if rows else None


def start_async_backfill(session_id, drivers=None, laps=None):
    requested = sorted({str(driver).lower() for driver in drivers or []})
    samples = sorted({f"{driver.lower()}:{int(lap)}" for driver, lap in laps or []})
    with transaction():
        execute_query("""INSERT INTO telemetry_jobs(session_id, required_drivers) VALUES (%s,%s)
            ON CONFLICT(session_id) DO NOTHING""", (session_id, requested))
        execute_query("""UPDATE telemetry_jobs SET state='queued', attempts=0, stage='Queued', progress_pct=0,
            error=NULL, updated_at=now() WHERE session_id=%s AND state IN ('failed','completed')
            AND (NOT required_drivers @> %s::text[] OR NOT required_samples @> %s::text[] OR updated_at < now()-interval '15 minutes')""", (session_id, requested, samples))
        execute_query("""UPDATE telemetry_jobs SET required_drivers=ARRAY(
            SELECT DISTINCT unnest(required_drivers || %s::text[])) WHERE session_id=%s
            AND NOT required_drivers @> %s::text[]""", (requested, session_id, requested))
        execute_query("""UPDATE telemetry_jobs SET required_samples=ARRAY(SELECT DISTINCT unnest(required_samples || %s::text[]))
            WHERE session_id=%s AND NOT required_samples @> %s::text[]""", (samples, session_id, samples))
        job = get_backfill_job(session_id)
        if _worker and job and job["status"] == "in_progress":
            after_commit(_worker.notify)
    return job


def run_one():
    from .fastf1_collector import FastF1Collector
    token = str(uuid.uuid4())
    rows = execute_query("""UPDATE telemetry_jobs SET state='running', lease=%s, attempts=attempts+1,
        lease_until=now()+interval '5 minutes', stage='Fetching session', updated_at=now()
        WHERE session_id=(SELECT session_id FROM telemetry_jobs WHERE state='queued'
        OR (state='running' AND lease_until<now()) ORDER BY updated_at FOR UPDATE SKIP LOCKED LIMIT 1)
        RETURNING session_id, required_drivers, required_samples, attempts""", (token,), fetch=True)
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
        ok = FastF1Collector().backfill_telemetry(job["session_id"], progress, job["required_samples"])
        if not ok:
            raise ValueError("Session could not be loaded")
        # Bind the finish transition to the current driver requirements under a row lock.
        with transaction():
            current = execute_query("SELECT required_drivers, required_samples FROM telemetry_jobs WHERE session_id=%s AND lease=%s FOR UPDATE",
                                    (job["session_id"], token), fetch=True)
            if not current:
                return True
            coverage = execute_query("""SELECT DISTINCT lower(t.driver_id) AS id, lower(d.code) AS code,
                lower(d.last_name) AS surname,t.lap_number FROM telemetry_metadata t JOIN drivers d ON d.id=t.driver_id
                WHERE t.session_id=%s AND t.data_points_count>0 AND t.sample_data IS NOT NULL""", (job["session_id"],), fetch=True)
            covered = {row[field] for row in coverage for field in ("id", "code", "surname") if row[field]}
            available = {f"{row[field]}:{row['lap_number']}" for row in coverage for field in ("id", "code", "surname") if row[field]}
            missing = set(current[0]["required_samples"]) - available
            if missing - set(job["required_samples"]):
                execute_query("""UPDATE telemetry_jobs SET state='queued', stage='Additional laps requested', attempts=0,
                    lease=NULL,lease_until=NULL,updated_at=now() WHERE session_id=%s AND lease=%s""", (job["session_id"], token))
                return True
            if missing:
                raise ValueError("Requested lap unavailable")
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


def next_delay():
    rows = execute_query("""SELECT extract(epoch FROM min(
        CASE WHEN state='running' THEN lease_until ELSE now() END)-now()) AS delay
        FROM telemetry_jobs WHERE state IN ('running','queued')""", fetch=True)
    delay = rows[0]["delay"]
    return max(.1, float(delay)) if delay is not None else None


def start_worker():
    global _worker
    if _worker and _worker.thread.is_alive():
        return
    _worker = TelemetryWorker(run_one, next_delay, os.getenv("REDIS_URL"))
    _worker.start()
