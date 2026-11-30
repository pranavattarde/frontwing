import pandas as pd
from app.services.replay_archive import measured_points, team_label


def test_timing_channels_need_a_measured_complete_lap():
    time = pd.to_timedelta(range(25), unit="s")
    trace = pd.DataFrame({"Time": time, "X": range(25), "Y": range(25), "Z": 0, "Speed": 180})
    samples = measured_points(trace, 24)
    assert len(samples) == 25 and samples[-1]["d"] == 1200
    assert "th" not in samples[0]
    assert measured_points(trace.iloc[5:], 24) == []
    assert measured_points(trace.drop(columns="Z"), 24) == []
    assert measured_points(trace.drop(index=range(5, 11)), 24) == []


def test_team_names_remain_distinct_across_seasons():
    assert team_label("Red Bull", 2026) == "Red Bull Racing"
    assert team_label("RB F1 Team", 2026) == "Racing Bulls"
    assert team_label("RB F1 Team", 2024) == "RB"
