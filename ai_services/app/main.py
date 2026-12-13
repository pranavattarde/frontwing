import os
import sys
import time

# Guarantee UTF-8 stream handling across Windows console environments
if hasattr(sys.stdout, "reconfigure"):
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass
if hasattr(sys.stderr, "reconfigure"):
    try:
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

from datetime import datetime, timezone
from fastapi import FastAPI, HTTPException, Depends, Request, Response
from app.core.service_auth import require_gateway
from pydantic import BaseModel
from typing import Dict, Any, Optional, List

from app.scoring.aggregator import calculate_race_scores
from app.simulation.simulation_engine import run_strategy_simulation
from app.agents.planner import run_ai_race_engineer
from app.agents.strategy_planner import run_strategy_planner
from app.agents.memory import resolve_context
from app.core.logger import logger
from app.core.usage import summary

is_production = os.getenv("ENVIRONMENT", "").lower() == "production" or os.getenv("NODE_ENV", "").lower() == "production"

def safe_error_detail(e: Exception) -> str:
    """Mask internal technical stack traces / SQL errors in production."""
    return "An internal error occurred in AI service." if is_production else str(e)

app = FastAPI(
    dependencies=[Depends(require_gateway)],
    title="FrontWing AI Service",
    description="FastAPI service for Formula 1 telemetry scoring and strategy simulations",
    version="1.0.0",
    docs_url=None if is_production else "/docs",
    redoc_url=None if is_production else "/redoc",
    openapi_url=None if is_production else "/openapi.json"
)

class ScoreRequest(BaseModel):
    session_id: str
    driver_id: str
    data: Dict[str, Any] # Contains metrics needed for calculations

class SimulationRequest(BaseModel):
    session_id: str
    driver_id: str
    simulated_pit_lap: int
    target_compound: Optional[str] = None
    save_to_db: Optional[bool] = True

class SessionLoadRequest(BaseModel):
    year: int
    gp: str
    session: str = "R"

from app.core.startup import run_startup_health_checks

# Run validation checks on FastAPI boot
@app.on_event("startup")
def startup_event():
    logger.info("[Startup] Starting telemetry worker.")
    from app.ingestion.jobs import start_worker
    start_worker()


@app.get("/ready")
def readiness():
    from app.core.db import execute_query
    try:
        execute_query("SELECT t.session_id,t.required_samples,s.data_revision,g.singleton FROM telemetry_jobs t, sessions s, gateway_identity g LIMIT 0", fetch=True)
        from app.core.release import source_revision
        return {"ready": True, "revision": source_revision()}
    except Exception:
        raise HTTPException(status_code=503, detail="Storage unavailable")


@app.get("/health")
def health_check():
    """Health check endpoint."""
    return {"status": "healthy", "service": "frontwing-ai-services"}

@app.get("/health/diagnostics")
def health_diagnostics():
    """Enterprise health and service diagnostics endpoint."""
    try:
        diagnostics = run_startup_health_checks()
        return diagnostics
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))

@app.post("/hero/refresh")
def refresh_hero_endpoint():
    """Refreshes live FastF1 championship schedule and authentic race debrief into PostgreSQL."""
    try:
        from app.services.hero_service import fetch_and_save_hero_schedule
        payload = fetch_and_save_hero_schedule()
        return {"status": "success", "hero": payload}
    except Exception as e:
        logger.error(f"Error refreshing hero schedule: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail=safe_error_detail(e))

@app.post("/sessions/sync-latest")
@app.post("/sessions/reconcile/{offset}")
def sync_latest_session(offset: int = 0):
    if offset not in (0, 1, 2):
        raise HTTPException(status_code=422, detail="Choose one of the three recent rounds.")
    return run_publication(str(offset))


@app.post("/maintenance/archive/{year}/{number}")
def restore_historical_race(year: int, number: int):
    if not (2018 <= year <= datetime.now(timezone.utc).year and 1 <= number <= 40):
        raise HTTPException(422, detail="Unknown championship round.")
    return run_publication("--round", str(year), str(number))


@app.post("/maintenance/archive-batch/{year}/{first}")
def restore_historical_batch(year: int, first: int):
    if not (2018 <= year <= datetime.now(timezone.utc).year and first in range(1, 41, 6)):
        raise HTTPException(422, detail="Unknown championship batch.")
    from app.services.history_archive import restore_batch
    return evidence_result(restore_batch, year, first)


def run_publication(*args):
    import json
    import subprocess
    import sys
    from pathlib import Path
    try:
        completed = subprocess.run([sys.executable, "-m", "app.ingestion.published_race", *args],
                                   cwd=Path(__file__).resolve().parents[1], capture_output=True,
                                   text=True, check=True, timeout=140)
        return json.loads(completed.stdout.splitlines()[-1])
    except Exception as exc:
        # Report only the category of the worker failure, never raw stderr or credentials.
        reason = type(exc).__name__
        if isinstance(exc, subprocess.CalledProcessError):
            import re
            lines = (exc.stderr or "").strip().splitlines()
            if lines and re.fullmatch(r"[A-Za-z_.]{2,90}", lines[-1].partition(":")[0]):
                reason = lines[-1].partition(":")[0]
        logger.error("Race synchronization failed for %s (%s)", args, reason)
        raise HTTPException(status_code=503, detail="Published timing could not be synchronized") from exc


@app.post("/score")
def score_driver(req: ScoreRequest):
    """Calculates and aggregates race performance scores for a driver."""
    try:
        # Inject session_id and driver_id into data dictionary
        payload = dict(req.data)
        payload["session_id"] = req.session_id
        payload["driver_id"] = req.driver_id
        
        # Save to DB defaults to True, but can be controlled via parameter
        results = calculate_race_scores(payload, save_to_db=True)
        return {
            "status": "success",
            "results": results
        }
    except Exception as e:
        logger.error(f"Error calculating race scores: {e}")
        raise HTTPException(status_code=500, detail=safe_error_detail(e))

@app.post("/simulate")
def simulate_strategy(req: SimulationRequest):
    """Runs a 'What-If' strategy simulation for a pit stop on a given lap."""
    try:
        results = run_strategy_simulation(
            session_id=req.session_id,
            driver_id=req.driver_id,
            simulated_pit_lap=req.simulated_pit_lap,
            target_compound=req.target_compound,
            save_to_db=req.save_to_db
        )
        return {
            "status": "success",
            "results": results
        }
    except ValueError as ve:
        logger.warning(f"Validation failure during simulation: {ve}")
        raise HTTPException(status_code=400, detail=str(ve))
    except Exception as e:
        logger.error(f"Error running strategy simulation: {e}")
        raise HTTPException(status_code=500, detail=safe_error_detail(e))

@app.post("/sessions/load")
def load_session(req: SessionLoadRequest):
    """Downloads or loads an F1 session on demand via FastF1 and persists into PostgreSQL."""
    try:
        from app.ingestion.fastf1_collector import FastF1Collector
        collector = FastF1Collector()
        result = collector.load_session(req.year, req.gp, req.session)
        if result.get("status") == "error":
            raise HTTPException(status_code=422, detail="Requested session data is unavailable")
        return result
    except HTTPException:
        raise
    except Exception as exc:
        logger.error("Session load unavailable: %s", type(exc).__name__)
        raise HTTPException(status_code=503, detail="Session storage or upstream service unavailable") from exc

class QueryRequest(BaseModel):
    question: str
    session_id: Optional[str] = None
    driver_id: Optional[str] = None
    conversation_id: Optional[str] = None
    history: Optional[List[Dict[str, Any]]] = None
    grand_prix: Optional[str] = None
    season: Optional[int] = None
    drivers: Optional[List[str]] = None
    context: Optional[Dict[str, Any]] = None

@app.post("/engineer/query")
def engineer_query(req: QueryRequest):
    """Interacts with the AI Race Engineer StateGraph to execute queries and gather evidence."""
    req_start_time = time.time()
    req_start_utc = datetime.now(timezone.utc).isoformat()
    logger.info(
        f"\n======================================================\n"
        f"[REQUEST_RECEIVED] UTC: {req_start_utc}\n"
        f"Caller Session ID: {req.session_id} | Caller Driver ID: {req.driver_id} | Grand Prix: {req.grand_prix} | Drivers: {req.drivers} | Conversation ID: {req.conversation_id}\n"
        f"======================================================"
    )
    try:
        session_id = req.session_id
        driver_id = req.driver_id
        history = req.history or []
        if history:
            resolved = resolve_context(history, req.question)
            session_id = session_id or resolved.get("session_id")
            driver_id = driver_id or resolved.get("driver_id")

        # Build composite context object
        req_context = dict(req.context or {})
        if history and not req_context.get("drivers") and not req.drivers:
            previous = history[-1].get("context") or {}
            if previous.get("drivers"):
                req_context["drivers"] = previous["drivers"]
        if req.grand_prix and "grand_prix" not in req_context:
            req_context["grand_prix"] = req.grand_prix
        if req.season and "season" not in req_context:
            req_context["season"] = req.season
        if req.drivers and "drivers" not in req_context:
            req_context["drivers"] = req.drivers
        if driver_id and "driver_id" not in req_context:
            req_context["driver_id"] = driver_id
        if session_id and "session_id" not in req_context:
            req_context["session_id"] = session_id
            
        # Execute agent graph
        response = run_ai_race_engineer(
            question=req.question,
            session_id=session_id,
            driver_id=driver_id,
            history=history,
            context=req_context
        )
        
        total_duration_ms = int((time.time() - req_start_time) * 1000)
        req_end_utc = datetime.now(timezone.utc).isoformat()
        logger.info(
            f"\n======================================================\n"
            f"[RESPONSE_SENT] UTC: {req_end_utc}\n"
            f"Total End-to-End Latency: {total_duration_ms}ms\n"
            f"Tools Used: {response.get('tools_used', [])}\n"
            f"======================================================"
        )
        return {**response, "provider_usage": summary()}
    except Exception as e:
        total_duration_ms = int((time.time() - req_start_time) * 1000)
        req_end_utc = datetime.now(timezone.utc).isoformat()
        logger.error(
            f"[REQUEST_FAILED] UTC: {req_end_utc} | Latency: {total_duration_ms}ms | Error: {e}",
            exc_info=True
        )
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


@app.get("/sessions/backfill-status/{session_id}")
def get_session_backfill_status(session_id: str):
    """Returns the real-time progress and stage of an asynchronous telemetry backfill job."""
    from app.ingestion.jobs import get_backfill_job
    job = get_backfill_job(session_id)
    if not job:
        return {
            "session_id": session_id,
            "status": "not_found",
            "progress_pct": 0,
            "stage": "No backfill job active for this session.",
            "error": None
        }
    return job


class StrategyQueryRequest(BaseModel):
    question: str
    session_id: Optional[str] = None
    driver_id: Optional[str] = None
    grand_prix: Optional[str] = None
    season: Optional[int] = None
    conversation_id: Optional[str] = None
    history: Optional[List[Dict[str, Any]]] = None
    context: Optional[Dict[str, Any]] = None


@app.post("/strategy/query")
def strategy_query(req: StrategyQueryRequest):
    """Dedicated endpoint for Strategy Engineer analysis and counterfactual what-if simulations."""
    req_start_time = time.time()
    req_start_utc = datetime.now(timezone.utc).isoformat()
    logger.info(
        f"\n======================================================\n"
        f"[STRATEGY_REQUEST_RECEIVED] UTC: {req_start_utc}\n"
        f"Caller Session ID: {req.session_id} | Caller Driver ID: {req.driver_id} | Grand Prix: {req.grand_prix} | Season: {req.season} | Conv: {req.conversation_id}\n"
        f"======================================================"
    )
    try:
        req_context = req.context or {}
        if req.grand_prix and "grand_prix" not in req_context:
            req_context["grand_prix"] = req.grand_prix
        if req.season and "season" not in req_context:
            req_context["season"] = req.season
        if req.driver_id and "driver_id" not in req_context:
            req_context["driver_id"] = req.driver_id
        if req.session_id and "session_id" not in req_context:
            req_context["session_id"] = req.session_id

        response = run_strategy_planner(
            question=req.question,
            session_id=req.session_id,
            driver_id=req.driver_id,
            conversation_id=req.conversation_id,
            history=req.history,
            context=req_context
        )
        total_duration_ms = int((time.time() - req_start_time) * 1000)
        req_end_utc = datetime.now(timezone.utc).isoformat()
        logger.info(
            f"\n======================================================\n"
            f"[STRATEGY_RESPONSE_SENT] UTC: {req_end_utc}\n"
            f"Total Strategy Latency: {total_duration_ms}ms\n"
            f"Query Type: {response.get('query_type')}\n"
            f"======================================================"
        )
        return {**response, "provider_usage": summary()}
    except Exception as e:
        total_duration_ms = int((time.time() - req_start_time) * 1000)
        req_end_utc = datetime.now(timezone.utc).isoformat()
        logger.error(
            f"[STRATEGY_REQUEST_FAILED] UTC: {req_end_utc} | Latency: {total_duration_ms}ms | Error: {e}",
            exc_info=True
        )
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


class GhostBattleDataRequest(BaseModel):
    session_id: str
    driver_ids: List[str]


@app.get("/ghost-battle/available-years")
def ghost_battle_years():
    """Returns available racing seasons for 3D Ghost Battle."""
    try:
        from app.services.ghost_battle_service import get_available_years
        years = get_available_years()
        return {"status": "success", "years": years}
    except Exception as e:
        logger.error(f"Error fetching ghost battle available years: {e}")
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


@app.get("/ghost-battle/available-gps")
def ghost_battle_gps(year: Optional[int] = None):
    """Returns completed Grand Prix rounds for a season."""
    try:
        from app.services.ghost_battle_service import get_available_gps
        year = year or datetime.now(timezone.utc).year
        gps = get_available_gps(year)
        return {"status": "success", "year": year, "gps": gps}
    except Exception as e:
        logger.error(f"Error fetching ghost battle available GPs: {e}")
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


@app.get("/ghost-battle/drivers-teams")
def ghost_battle_roster(session_id: str):
    """Returns teams and driver rosters for a Grand Prix session."""
    try:
        from app.services.ghost_battle_service import get_drivers_teams
        roster = get_drivers_teams(session_id)
        return roster
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except Exception as e:
        logger.error(f"Error fetching ghost battle drivers and teams: {e}")
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


@app.post("/ghost-battle/data")
def ghost_battle_telemetry_data(req: GhostBattleDataRequest):
    """Generates 3D coordinates, speed, throttle, brake, and deltas for multi-driver ghost battle."""
    from app.services.replay_archive import ArchiveBusy, ReplayUnavailable
    try:
        from app.services.ghost_battle_service import get_ghost_battle_data
        data = get_ghost_battle_data(req.session_id, req.driver_ids)
        return data
    except ReplayUnavailable as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except ArchiveBusy as exc:
        raise HTTPException(status_code=503, detail=str(exc), headers={"Retry-After": "30"}) from exc
    except Exception as e:
        logger.error(f"Error generating ghost battle telemetry data: {e}")
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


from app.services import race_evidence
from app.services.replay_archive import ReplayUnavailable, ArchiveBusy


def evidence_result(fn, *args):
    try:
        return fn(*args)
    except ArchiveBusy as exc:
        raise HTTPException(503, detail=str(exc)) from exc
    except (LookupError, ReplayUnavailable) as exc:
        raise HTTPException(404, detail=str(exc)) from exc
    except Exception as exc:
        logger.exception("Race evidence request failed")
        raise HTTPException(503, detail="The timing archive is temporarily unavailable.") from exc


@app.get("/race-evidence/{session_id}")
def race_catalog(session_id: str):
    return evidence_result(race_evidence.catalog, session_id)


@app.get("/race-evidence/{session_id}/laps/{driver}/{lap}")
def recorded_lap(session_id: str, driver: str, lap: int):
    return evidence_result(race_evidence.trace, session_id, driver, lap)


def _playback_response(request, session_id, index=None):
    import gzip
    from app.services.race_playback import replay

    result = evidence_result(replay, session_id, index)
    if result is None:
        return {"pending": True, "retry_after": 3}
    headers = {"Vary": "Accept-Encoding"}
    if "gzip" in request.headers.get("accept-encoding", "").lower().split(", "):
        headers["Content-Encoding"] = "gzip"
    else:
        result = gzip.decompress(result)
    return Response(content=result, headers=headers, media_type="application/json")


@app.get("/race-evidence/{session_id}/replay")
def replay_manifest(request: Request, session_id: str):
    return _playback_response(request, session_id)


@app.get("/race-evidence/{session_id}/replay/{index}")
def replay_window(request: Request, session_id: str, index: int):
    return _playback_response(request, session_id, index)


@app.get("/race-evidence/{session_id}/forecast/{driver}/{lap}")
def pit_forecast(session_id: str, driver: str, lap: int):
    return {"forecast": evidence_result(race_evidence.forecast, session_id, driver, lap)}


@app.post("/race-evidence/{session_id}/refresh")
def refresh_evidence(session_id: str):
    evidence_result(race_evidence.publish, session_id, True)
    return {"status": "checked", "session_id":session_id}


@app.post("/maintenance/warm-laps")
def warm_laps():
    return evidence_result(race_evidence.warm)


@app.post("/maintenance/publication-health")
def publication_health():
    return evidence_result(race_evidence.publication_health)


@app.get("/calendar/races/{session_id}")
def resolve_calendar_race(session_id: str):
    return evidence_result(race_evidence.resolve_calendar_race, session_id)
