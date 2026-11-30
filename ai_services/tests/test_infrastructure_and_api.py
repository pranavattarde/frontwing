"""
test_infrastructure_and_api.py
Tests FastAPI server endpoints, configuration validation, prompt loading & disk caching,
startup diagnostics, and the asynchronous backfill job registry & timeout mechanism.
"""
import os
import time
import pytest
from fastapi.testclient import TestClient
from app.main import app
from app.core.config import settings
from app.prompts.loader import load_prompt, _PROMPT_CACHE
from app.core.startup import run_startup_health_checks
from app.ingestion.jobs import start_async_backfill


@pytest.fixture(scope="module")
def client():
    return TestClient(app)


def test_api_health_endpoint(client):
    """Verifies GET /health returns 200 with service metadata."""
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json() == {"status": "healthy", "service": "frontwing-ai-services"}


def test_api_simulate_missing_data_error(gateway_client):
    """Verifies POST /simulate validates session existence and returns 400 for non-existent session."""
    response = gateway_client.post("/simulate", json={
        "session_id": "non_existent_session_99",
        "driver_id": "leclerc",
        "simulated_pit_lap": 20,
        "save_to_db": False
    })
    assert response.status_code == 400
    assert "No timing data found in database" in response.json()["detail"]


def test_settings_validation():
    """Verifies environment variables load and validate correctly."""
    assert settings.DATABASE_URL is not None
    assert settings.REDIS_URL is not None
    settings.validate_or_raise()


def test_prompt_loader_caching_and_fallbacks():
    """Verifies prompt loader reads templates, caches in memory, and falls back gracefully."""
    _PROMPT_CACHE.clear()
    content = load_prompt("planning")
    assert len(content) > 0
    assert "planning" in _PROMPT_CACHE

    # Non-existent template fallback
    fallback = load_prompt("non_existent_prompt_99")
    assert "F1 AI Engineer" in fallback


def test_startup_health_diagnostics():
    """Verifies startup diagnostics inspects database, redis, prompts, and tools."""
    diagnostics = run_startup_health_checks()
    assert "environment" in diagnostics
    assert "prompts" in diagnostics
    assert "knowledge" in diagnostics
    assert "database" in diagnostics
    assert "redis" in diagnostics
    assert "providers" in diagnostics
    assert "healthy" in diagnostics


def test_async_backfill_deduplication():
    from app.core.db import execute_query
    from uuid import uuid4
    key = "test_" + str(uuid4())
    try:
        first = start_async_backfill(key, ["norris"], [("norris", 12)])
        second = start_async_backfill(key, ["hamilton"], [("hamilton", 8)])
        assert first["session_id"] == second["session_id"] == key
        rows = execute_query("SELECT required_drivers,required_samples FROM telemetry_jobs WHERE session_id=%s", (key,), fetch=True)
        assert len(rows) == 1
        assert set(rows[0]["required_samples"]) == {"norris:12", "hamilton:8"}
        assert set(rows[0]["required_drivers"]) == {"hamilton", "norris"}
    finally:
        execute_query("DELETE FROM telemetry_jobs WHERE session_id=%s", (key,))


def test_new_trace_only_publishes_measured_channels(tmp_path, monkeypatch):
    import json
    import pandas as pd
    from app.ingestion import fastf1_collector as collector
    measured = []
    monkeypatch.setattr(collector, "execute_query", lambda sql, args: measured.append(args))
    instance = object.__new__(collector.FastF1Collector)
    instance.cache_dir = str(tmp_path)
    (tmp_path / "telemetry").mkdir()
    samples = pd.DataFrame({"Distance": [10, 20], "Speed": [200, 170], "Brake": [None, False]})
    instance._downsample_and_save_telemetry("session", "driver", 5, samples)
    points = json.loads(measured[0][-2])
    assert points == [{"distanceM": 10, "speed": 200}, {"distanceM": 20, "speed": 170, "brake": False}]
    assert set(measured[0][-1]) == {"distanceM", "speed", "brake"}
