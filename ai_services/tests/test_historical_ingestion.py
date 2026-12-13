"""Historical imports must keep stored weekend identities and distinguish incomplete sources."""

from types import SimpleNamespace

import pandas as pd
import pytest

from app.ingestion import published_race as publisher
from app.ingestion.weekend import event_key, plan_rounds


def event(identifier, number, name, sessions=True):
    return dict(id=identifier, round=number, name=name, has_sessions=sessions)


def test_double_header_keeps_the_original_weekend_even_at_the_same_venue():
    stored = [event("2020_austria_gp", 1, "Austrian Grand Prix")]
    calendar = [("Austrian Grand Prix", 1), ("Styrian Grand Prix", 2)]
    assert plan_rounds(stored, 2020, "Styrian Grand Prix", 2, calendar) == ("2020_styrian_gp", {})
    assert plan_rounds(stored, 2020, "Austrian Grand Prix", 1, calendar) == ("2020_austria_gp", {})
    assert event_key("S├úo Paulo Grand Prix") == event_key("São Paulo Grand Prix")


def test_provisional_slots_can_move_only_with_unambiguous_identity():
    calendar = [("British Grand Prix", 9), ("Belgian Grand Prix", 10), ("Dutch Grand Prix", 12)]
    stored = [event("british", 12, "British Grand Prix"), event("dutch", 9, "Dutch GP")]
    assert plan_rounds(stored, 2026, "British Grand Prix", 9, calendar) == ("british", {"british": 9, "dutch": 12})
    occupied = [event("manual", 10, "Other GP")]
    with pytest.raises(ValueError):
        plan_rounds(occupied, 2026, "Belgian Grand Prix", 10, calendar)
    occupied[0]["has_sessions"] = False
    assert plan_rounds(occupied, 2026, "Belgian Grand Prix", 10, calendar) == ("2026_belgian_gp", {"manual": 100})
    with pytest.raises(ValueError):
        plan_rounds(stored, 2026, "British Grand Prix", 12, calendar)
    with pytest.raises(ValueError):
        plan_rounds(stored + [event("extra", 11, "British GP")], 2026, "British Grand Prix", 9, calendar)


def race():
    return SimpleNamespace(name="Race", date=pd.Timestamp("2024-04-07T05:00:00"),
                           event={"EventName": "Japanese Grand Prix", "RoundNumber": 4},
                           results=pd.DataFrame([dict(DriverNumber="7", Position=None, Abbreviation="TST")]))


def test_missing_classification_requires_exact_calendar_result(monkeypatch):
    def results(year, number, date):
        assert (year, number, date) == (2024, 4, "2024-04-07")
        return "source", [{"number": "7", "grid": "2", "points": "25", "position": "1",
                           "Driver": {"code": "TST", "driverId": "test", "givenName": "A", "familyName": "Test"},
                           "Constructor": {"name": "Team"}}]
    monkeypatch.setattr(publisher, "race_entry_results", results)
    frame, source = publisher.ensure_results(race(), 2024, 4)
    assert source == "Jolpica F1"
    assert frame.DriverId.tolist() == ["test"]
    assert not publisher.classified(pd.concat([frame, frame]))
    monkeypatch.setattr(publisher, "race_entry_results", lambda *args: None)
    with pytest.raises(ValueError, match="verified race classification"):
        publisher.ensure_results(race(), 2024, 4)


def test_archived_timing_maps_by_number_and_rejects_unknown_entrant(monkeypatch):
    entry = dict(driver_number=7, lap_number=2, lap_duration=87.243)
    source = SimpleNamespace(http=SimpleNamespace(close=lambda: None), laps=[entry], session_key=123,
                             load_race=lambda: None, rows=lambda *args: [])
    monkeypatch.setattr(publisher, "ReplayArchive", lambda *args: source)
    result = publisher.archived_timing(race(), "unused")
    assert result.laps.iloc[0].Driver == "TST"
    assert result.laps.iloc[0].LapTime == pd.Timedelta(milliseconds=87243)
    assert result.laps.Sector1Time.isna().all()
    entry["driver_number"] = 8
    with pytest.raises(ValueError, match="drivers do not match"):
        publisher.archived_timing(race(), "unused")


def test_older_crossings_paginate_by_timing_count_and_reject_mixed_weekends(monkeypatch):
    session = race()
    session.results["DriverId"] = "test"
    monkeypatch.setattr(publisher.time, "sleep", lambda _: None)
    bad_date = False

    def page(self, url, params, timeout):
        offset = params["offset"]
        record = {"season": "2024", "round": "4", "date": "2024-04-08" if bad_date else "2024-04-07",
                  "Laps": [{"number": offset + 1, "Timings": [{"driverId": "test", "time": "1:29.012"}]}]}
        payload = {"MRData": {"total": "2", "offset": offset, "RaceTable": {"Races": [record]}}}
        return SimpleNamespace(raise_for_status=lambda: None, json=lambda: payload)

    monkeypatch.setattr(publisher.requests.Session, "get", page)
    result = publisher.historical_timing(session, 2024, 4)
    assert result.laps.LapNumber.tolist() == [1, 2]
    assert result.laps.LapTime.iloc[-1] == pd.Timedelta(milliseconds=89012)
    assert result.laps.Compound.tolist() == ["UNKNOWN", "UNKNOWN"]
    bad_date = True
    with pytest.raises(ValueError, match="different event"):
        publisher.historical_timing(session, 2024, 4)
