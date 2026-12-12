from contextlib import nullcontext
from datetime import datetime, timezone
from threading import Event
from types import SimpleNamespace

import pandas as pd
import pytest
from requests import ConnectionError

from app.services import race_playback as race
from app.services.lap_archive import samples
from app.services.replay_archive import ArchiveBusy, measured_points
from app.services.replay_cache import ReplayCache, unpack


def lap(code, number, lap, start, seconds):
    return dict(driver=code, number=number, lap=lap, start=start, end=start + seconds,
                duration=seconds, pos=number, compound="MEDIUM", key=2345)


@pytest.fixture()
def recording(monkeypatch):
    monkeypatch.delenv("REDIS_URL", raising=False)
    monkeypatch.setattr(race, "transaction", nullcontext)
    monkeypatch.setattr(race.race_evidence, "event", lambda session: {"year": 2025, "round": 2})
    monkeypatch.setattr(race.race_evidence, "publish", lambda session: None)
    rows = [
        lap("AAA", 1, 1, 1000, 90),
        lap("BBB", 2, 1, 1000, 93),
        lap("AAA", 1, 2, 1090, 88.5),
        lap("BBB", 2, 2, 1093, 91.75),
    ]

    def db(sql, params, fetch):
        if "FOR SHARE" in sql:
            return [dict(revision=4, checked_at=datetime.now(timezone.utc), source="OpenF1")]
        return [dict(timing=r, sector_1_ms=20005, sector_2_ms=30100, sector_3_ms=None) for r in rows]

    monkeypatch.setattr(race, "query", db)
    monkeypatch.setattr(race, "CACHE", ReplayCache())

    def provider(key, origin, start, end, number, positions_only):
        assert key == 2345 and origin == 1000
        if positions_only:
            return {number: {"xy": [[start + i, i * 60, i * 25, 2] for i in range(int(end - start) + 1)]}}
        return {1: {"xy": [[start + i * 0.5, i, i + 2, 0] for i in range(6)],
                    "car": [[start, 220, 90, 0, 5, 11000, None]]}}

    monkeypatch.setattr(race, "_open_rows", provider)
    yield rows
    race.CACHE.workers.shutdown()


def test_one_clock_all_laps_and_measured_sector_times(recording):
    m = unpack(race.replay("race"))
    assert m["duration_s"] == 184.75
    assert m["chunk_s"] == 90
    assert m["revision"] == 4
    assert m["origin"] == 1000
    assert [(r["start"], r["end"]) for r in m["laps"]] == [(0, 90), (0, 93), (90, 178.5), (93, 184.75)]
    assert m["laps"][1]["sectors"] == [20.005, 30.1, None]
    assert m["centerline"][0] == [0, 0, 2]


def test_overlapping_stream_keeps_source_times_and_partial_coverage(recording):
    a = unpack(race.replay("race", 1))
    assert (a["start"], a["end"]) == (90, 180)
    assert a["drivers"][0]["xy"][0][0] == 88
    assert a["drivers"][0]["car"][0][4:] == [5, 11000, None]
    assert a["unavailable_drivers"] == ["BBB"] and a["incomplete"]
    assert unpack(race.replay("race", 2))["end"] == 184.75
    with pytest.raises(LookupError):
        race.replay("race", 3)
    with pytest.raises(LookupError):
        race.replay("race", -1)


def test_position_checks_reject_short_outliers_and_mark_persistent_gaps():
    points = [[0, 0, 0, 0], [.2, 4000, 100, 0], [.4, 4070, 110, 0], [.6, 102, 2, 0],
              [1.0, 200, 2, 0], [6, 302, 3, 0]]
    good, quality = race._check(points, [[0], [4]])
    assert quality["rejected"] == 2
    assert quality["gaps"] == [[1.0, 6]] and quality["car_gaps"] == [[0, 4]]
    assert good[1] == points[3]


def test_car_channels_are_independent_and_missing_fields_remain_null():
    rows = [(5, {"speed": 650}), (1, {"brake": 100, "speed": 83}), (2, {"drs": 0, "n_gear": 4}),
            (2, {"drs": 2, "n_gear": 5}), (3, {"speed": float("nan")})]
    assert race._channel(rows, False) == [[1, 83, None, 1, None, None, None], [2, None, None, None, 5, None, 2]]


def test_fastf1_uses_recorded_utc_alignment_on_fallback(monkeypatch):
    frame = pd.DataFrame({"SessionTime": pd.to_timedelta([2, 3, 4], unit="s"),
                          "Speed": [130, 133, 136], "RPM": [8400, 8500, 8550],
                          "X": [10, 20, 30], "Y": [2, 3, 4], "Z": [1, 2, 3]})
    fake = SimpleNamespace(t0_date=pd.Timestamp(998, unit="s"), car_data={"7": frame}, pos_data={"7": frame})
    monkeypatch.setattr(race, "telemetry_session", lambda y, r: fake)

    def unavailable(*args):
        raise ConnectionError("supplier unavailable")

    monkeypatch.setattr(race, "_open_rows", unavailable)
    source, vehicles = race._read({"event": {"year": 2026, "round": 1}, "key": 1, "origin": 1000}, 0, 2)
    assert source == "FastF1" and vehicles[7]["xy"][0] == [0, 10, 2, 1]
    assert vehicles[7]["car"][-1][5] == 8550


def test_cold_load_is_bounded_and_duplicate_pollers_share_one_job(monkeypatch):
    monkeypatch.delenv("REDIS_URL", raising=False)
    cache = ReplayCache(workers=1, backlog=1)
    calls = []
    release = Event()

    def load():
        calls.append(1)
        release.wait(3)
        return {"item": "a"}

    try:
        assert cache.request("a", load, ttl=120, wait=0) is None
        assert cache.request("a", load, ttl=120, wait=0) is None
        with pytest.raises(ArchiveBusy):
            cache.request("b", load, ttl=120, wait=0)
        release.set()
        result = cache.request("a", load, ttl=120)
        assert unpack(result) == {"item": "a"}
        assert cache.request("a", load, ttl=120) == result
        assert calls == [1]
    finally:
        release.set()
        cache.workers.shutdown()


def test_optional_engine_channels_do_not_invalidate_existing_samples():
    fields = pd.DataFrame([dict(t=i, speed=180, throttle=95, brake=0, rpm=8400 if i else None,
                                n_gear=5, drs=None) for i in range(15)])
    data = samples(fields, pd.DataFrame(), 14)
    assert len(data["car"]) == 15 and len(data["car"][0]) == 5
    assert data["powertrain"][0] == [0, 5, None, None]
    assert data["powertrain"][-1] == [14, 5, 8400, None]
    lap_frame = pd.DataFrame(dict(Time=pd.to_timedelta(range(15), unit="s"), X=range(15), Y=5, Z=0,
                                  Speed=180, RPM=11000, DRS=10))
    reading = measured_points(lap_frame, 14)[1]
    assert reading["rpm"] == 11000 and reading["drs"] == 10
