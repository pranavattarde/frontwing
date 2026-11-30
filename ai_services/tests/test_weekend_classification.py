from types import SimpleNamespace
import pandas as pd
from app.services.hero_service import race_classification, resolve_circuit_for_event, select_weekend


def test_duration_and_missing_source_fields():
    rows = pd.DataFrame([
        {"Position": 1, "Abbreviation": "ONE", "FullName": "Winner", "Status": "Finished",
         "Time": pd.Timedelta("01:23:58.209")},
        {"Position": 2, "Abbreviation": "TWO", "FullName": "Runner-up", "Status": "+1 Lap", "Time": pd.NaT},
    ])
    race = SimpleNamespace(results=rows, laps=None)
    actual = race_classification(race)
    assert actual["winner"]["time"] == "1:23:58.209"
    assert actual["podium"][1]["time"] == "+1 Lap"
    assert actual["fastest_lap"] is None
    rows.loc[0, "Time"] = pd.NaT
    assert race_classification(race)["winner"]["time"] is None
    assert race_classification(race)["timing_note"]


def test_layout_by_year():
    assert resolve_circuit_for_event("Abu Dhabi Grand Prix", "Yas Marina", "UAE", 2026)["length_km"] == 5.281
    assert resolve_circuit_for_event("Abu Dhabi Grand Prix", "Yas Marina", "UAE", 2020)["length_km"] is None
    assert resolve_circuit_for_event("Example GP", "Example", "", 2026)["turns"] is None


def test_race_day_uses_classification_and_offseason_keeps_finale():
    starts = pd.to_datetime(["2026-03-08T15:00Z", "2026-12-06T13:00Z"])
    schedule = pd.DataFrame({"RoundNumber": [1, 2], "EventDate": starts, "Session5DateUtc": starts})
    def choose(when, classified):
        event, state, previous, _ = select_weekend(schedule, pd.Timestamp(when), lambda n: {"round": n} if n in classified else None)
        return event["RoundNumber"], state, None if previous is None else previous["RoundNumber"]
    assert choose("2026-02-01T12:00Z", []) == (1, "UPCOMING_RACE_WEEKEND", None)
    assert choose("2026-03-08T15:30Z", []) == (1, "AWAITING_CLASSIFICATION", None)
    assert choose("2026-03-08T18:00Z", [1]) == (2, "UPCOMING_RACE_WEEKEND", 1)
    assert choose("2026-12-20T12:00Z", [1, 2]) == (2, "SEASON_COMPLETED", 2)
