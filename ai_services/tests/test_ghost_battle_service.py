from types import SimpleNamespace

import pandas as pd
import pytest
from app.services import ghost_battle_service as replay
from app.services.ghost_battle_service import (
    get_available_years,
    get_available_gps,
    get_drivers_teams,
    get_team_color
)

def test_available_years_includes_2026_and_past_seasons():
    years = get_available_years()
    assert isinstance(years, list)
    assert len(years) >= 5
    assert 2026 in years
    assert 2024 in years
    # Verify sorted descending
    assert years == sorted(years, reverse=True)

def test_available_gps_for_2026():
    gps_2026 = get_available_gps(2026)
    assert isinstance(gps_2026, list)
    assert len(gps_2026) > 0
    # First race should be Australian GP
    first_round = gps_2026[0]
    assert first_round['year'] == 2026
    assert first_round['round'] == 1
    assert 'australian' in first_round['session_id'].lower()

def test_drivers_teams_for_2026_grid():
    roster = get_drivers_teams("2026_australian_gp_race")
    assert roster['status'] == 'success'
    assert roster['year'] == 2026
    assert len(roster['teams']) >= 10
    assert len(roster['drivers']) >= 20

    team_names = [t['name'].lower() for t in roster['teams']]
    # Verify 2026 new teams are present
    assert any('audi' in name for name in team_names)
    assert any('cadillac' in name for name in team_names)

    # Verify 2026 driver moves (Hamilton at Ferrari, Antonelli at Mercedes)
    driver_map = {d['code']: d for d in roster['drivers']}
    assert 'HAM' in driver_map
    assert 'ferrari' in driver_map['HAM']['team_name'].lower()
    assert 'ANT' in driver_map
    assert 'mercedes' in driver_map['ANT']['team_name'].lower()

def test_team_colors_fallback():
    assert get_team_color("Audi") == "#F50537"
    assert get_team_color("Cadillac") == "#909090"
    assert get_team_color("Ferrari") == "#E80020"
    assert get_team_color("Mercedes") == "#27F4D2"


@pytest.mark.parametrize("raw, expected", [("01", 1), (44.0, 44), ("", None), (0, None), (pd.NA, None)])
def test_race_number(raw, expected):
    assert replay._race_number(raw) == expected


def test_replay_identifies_the_car_and_compound_of_the_recorded_lap(monkeypatch, tmp_path):
    class Lap(dict):
        def get_telemetry(self):
            return self["Driver"] == "AAA"

    class Laps(pd.DataFrame):
        @property
        def _constructor(self):
            return Laps

        def pick_fastest(self):
            return Lap(self.iloc[0])

    session = SimpleNamespace(
        load=lambda **kwargs: None, date=pd.Timestamp("2024-01-01"),
        event={"EventName": "Test GP"},
        results=pd.DataFrame([
            dict(Abbreviation="AAA", DriverNumber="1", TeamName="Red Bull"),
            dict(Abbreviation="BBB", DriverNumber="44", TeamName="Mercedes"),
            dict(Abbreviation="CCC", DriverNumber="4", TeamName="McLaren"),
        ]),
        laps=Laps([
            dict(Driver="AAA", LapNumber=37, LapTime=pd.Timedelta(seconds=85), Compound="soft"),
            dict(Driver="BBB", LapNumber=18, LapTime=pd.Timedelta(seconds=86), Compound="WET"),
        ]),
    )

    def trace(number, lap):
        assert (number, lap) in {(44, 18), (4, None)}
        return lap or 22, 87, [None] * 3, True

    monkeypatch.setattr(replay.fastf1, "get_session", lambda *args: session)
    monkeypatch.setattr(replay, "ReplayArchive", lambda *args: SimpleNamespace(trace=trace))
    monkeypatch.setattr(replay, "CIRCUITS_CACHE_DIR", tmp_path)
    monkeypatch.setattr(replay, "measured_points", lambda valid, _duration: [
        dict(raw_x=0, raw_y=0, raw_z=0, s=120)
    ] if valid else [])
    data = replay.get_ghost_battle_data("2024_test_gp_race", ["AAA", "BBB", "CCC"])
    assert [(d["code"], d["number"], d["lap_number"], d["compound"], d["source"]) for d in data["drivers"]] == [
        ("AAA", 1, 37, "SOFT", "FastF1"),
        ("BBB", 44, 18, "WET", "OpenF1"),
        ("CCC", 4, 22, None, "OpenF1"),
    ]
