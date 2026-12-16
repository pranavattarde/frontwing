from copy import deepcopy

import pandas as pd

from app.services.lap_archive import samples
from app.services.race_moments import PitHistory, find_moments


def timing(driver, start, stop, loss):
    rows = []
    for lap in range(1, 17):
        duration = 90 + (loss if lap == stop else 0)
        start += duration
        rows.append(
            dict(
                driver=driver,
                lap=lap,
                end=start,
                duration=duration,
                age=lap if lap <= stop else lap - stop,
                compound="MEDIUM",
                out=lap == stop + 1,
                **{"in": lap == stop},
            )
        )
    return rows


def test_pit_swap_requires_line_crossings_and_both_pit_records():
    rows = timing("AAA", 3, 4, 10) + timing("BBB", 0, 5, 20)
    (m,) = find_moments(rows)
    assert (m["first"], m["last"], m["a"], m["b"], m["before"], m["after"]) == (
        3,
        6,
        "AAA",
        "BBB",
        -3,
        7,
    )
    assert m["tyres"][-1] == ["MEDIUM", 1]
    assert not find_moments([r for r in rows if (r["driver"], r["lap"]) != ("BBB", 3)])
    for row in rows:
        row["in"] = False
    assert not find_moments(rows)


def test_measured_lead_change_without_usable_position_trace():
    rows = timing("AAA", 1, 4, 10) + timing("BBB", 0, 5, 20)
    for row in rows:
        row["pos"] = 1 if ((row["lap"] >= 5) == (row["driver"] == "AAA")) else 2
        row["in"] = False
    (moment,) = find_moments(rows)
    assert moment["id"] == "lead-AAA-BBB-4-5"


def test_walk_forward_forecast_is_identical_with_future_rows_removed():
    rows = (
        timing("AAA", 0, 5, 19)
        + timing("BBB", 2, 7, 22)
        + timing("CCC", 6, 12, 24)
        + timing("DDD", 4, 14, 20)
    )
    history = PitHistory(rows)
    earlier = [
        r
        for r in rows
        if r["end"]
        <= next(r["end"] for r in rows if r["driver"] == "CCC" and r["lap"] == 11)
    ]
    prediction = history.predict("CCC", 12)
    assert prediction and prediction["rival"] == "DDD"
    assert prediction["cost_samples"] == 2 and prediction["interval"] is None
    assert prediction == PitHistory(earlier).predict("CCC", 12)
    changed = deepcopy(rows)
    for r in changed:
        if r["driver"] == "CCC" and r["lap"] >= 12:
            r["end"] += 50
    revised = PitHistory(changed)
    assert revised.predict("CCC", 12) == prediction
    assert (
        next(r["observed"] for r in revised.results if r["driver"] == "CCC")
        == next(r["observed"] for r in history.results if r["driver"] == "CCC") + 50
    )


def test_car_and_position_coverage_are_independent_and_missing_samples_stay_missing():
    car = pd.DataFrame([dict(t=t, speed=180, throttle=90, brake=0) for t in range(21)])
    xy = pd.DataFrame([dict(t=t, x=t * 2, y=t * 3) for t in range(21)])
    checked = samples(car, pd.DataFrame(), 20)
    assert checked["car"][-1][:2] == [1000, 20] and checked["xy"] == []
    assert samples(car[~car.t.between(6, 11)], xy, 20)["car"] == []
    assert len(samples(pd.DataFrame(), xy, 20)["xy"]) == 21
    assert not samples(car, xy.assign(x=0, y=0), 20)["xy"]


def test_accented_calendar_path_uses_gateway_wire_encoding(monkeypatch):
    import hashlib
    import hmac
    import time
    from fastapi import Depends, FastAPI
    from fastapi.testclient import TestClient
    from app.core import service_auth

    monkeypatch.setattr(
        service_auth, "execute_query", lambda *a, **k: [{"signing_key": "test-key"}]
    )
    app = FastAPI(dependencies=[Depends(service_auth.require_gateway)])

    @app.get("/race-evidence/{session}")
    def check(session: str):
        return {"session": session}

    stamp = str(int(time.time()))
    target = "/race-evidence/2026_s%C3%A3o_paulo_gp_race"
    message = "\n".join(["GET", target, hashlib.sha256(b"").hexdigest(), stamp])
    headers = {
        "X-FrontWing-Time": stamp,
        "X-FrontWing-Signature": hmac.new(
            b"test-key", message.encode(), hashlib.sha256
        ).hexdigest(),
    }
    reply = TestClient(app).get(target, headers=headers)
    assert (
        reply.status_code == 200 and reply.json()["session"] == "2026_são_paulo_gp_race"
    )


def test_warm_batch_preserves_progress_when_supplier_throttles(monkeypatch):
    from app.services import race_evidence
    from app.services.replay_archive import ArchiveBusy

    queued = [
        {"session_id": "race", "driver": d, "lap": 2} for d in ["AAA", "BBB", "CCC"]
    ]
    monkeypatch.setattr(race_evidence, "query", lambda *args, **kwargs: queued)
    attempted = []

    def read(session, driver, lap, retry):
        attempted.append(driver)
        if driver == "BBB":
            raise ArchiveBusy("provider backoff")
        return {"car": [[1]], "xy": []}

    monkeypatch.setattr(race_evidence, "trace", read)
    assert race_evidence.warm(limit=3) == {
        "checked": [["AAA", 2, True, False]],
        "updated_sessions": [],
        "deferred": [queued[1]],
    }
    assert attempted == ["AAA", "BBB"]


def test_warm_defers_missing_telemetry_but_checks_next_driver(monkeypatch):
    from app.services import race_evidence
    from app.services.replay_archive import ReplayUnavailable

    queued = [{"session_id": "race", "driver": d, "lap": 3} for d in ["AAA", "BBB", "CCC"]]
    leases = []

    def query(sql, params, fetch=False):
        if fetch:
            return queued
        leases.append(params)

    def read(session, driver, lap, retry):
        if driver == "AAA":
            raise ReplayUnavailable("no channels for this lap")
        if driver == "BBB":
            return {"pending": True}
        return {"car": [[1]], "xy": [[1]], "catalog_updated": True}

    monkeypatch.setattr(race_evidence, "query", query)
    monkeypatch.setattr(race_evidence, "trace", read)
    assert race_evidence.warm(limit=3) == {
        "checked": [["CCC", 3, True, True]],
        "updated_sessions": ["race"],
        "deferred": queued[:2],
    }
    assert leases == [("race", "AAA", 3)]


def test_warm_never_swallows_invalid_provider_requests(monkeypatch):
    import pytest
    from requests import Response, HTTPError
    from app.services import race_evidence

    def read(*args, **kwargs):
        invalid = Response()
        invalid.status_code = 400
        raise HTTPError(response=invalid)

    queued = [{"session_id": "race", "driver": "AAA", "lap": 3}]
    monkeypatch.setattr(race_evidence, "query", lambda *args, **kwargs: queued)
    monkeypatch.setattr(race_evidence, "trace", read)
    with pytest.raises(HTTPError):
        race_evidence.warm(limit=1)
