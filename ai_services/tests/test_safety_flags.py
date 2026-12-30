"""Exercise recorded track flags through the public replay manifest offline."""

from contextlib import nullcontext
from datetime import datetime, timezone
from types import SimpleNamespace

import pandas as pd
import pytest

from app.services import lap_archive, race_playback


def archive_rows(monkeypatch, statuses):
    rows = []
    for i, fields in enumerate(statuses, start=1):
        rows.append(dict(
            Driver="AAA", DriverNumber="7", LapNumber=i, LapStartTime=pd.Timedelta(seconds=(i - 1) * 90),
            Time=pd.Timedelta(seconds=i * 90), LapTime=pd.Timedelta(seconds=90), Position=1,
            TyreLife=i, Compound="HARD", PitOutTime=pd.NaT, PitInTime=pd.NaT, **fields,
        ))
    session = SimpleNamespace(laps=pd.DataFrame(rows))
    monkeypatch.setattr(lap_archive, "f1_session", lambda event: session)
    return lap_archive.fast_timing({})


@pytest.mark.parametrize("fields", [
    {}, {"TrackStatus": None}, {"TrackStatus": pd.NA}, {"TrackStatus": ""},
    {"TrackStatus": "3"}, {"TrackStatus": "48"}, {"TrackStatus": 4},
    {"TrackStatus": "4", "FastF1Generated": True},
])
def test_unconfirmed_track_states_are_not_scored(monkeypatch, fields):
    [row] = archive_rows(monkeypatch, [fields])
    assert "safety_car" not in row


def test_safety_car_state_survives_replay_manifest(monkeypatch):
    rows = archive_rows(monkeypatch, [
        {"TrackStatus": s} for s in ("1", "12", "4", "241", "5", "671", "6", "")
    ])
    monkeypatch.setattr(race_playback, "transaction", nullcontext)
    monkeypatch.setattr(race_playback.race_evidence, "publish", lambda session: None)
    monkeypatch.setattr(race_playback.race_evidence, "event", lambda session: {"year": 2022, "round": 1})
    monkeypatch.setattr(race_playback, "_centerline", lambda index: ([], "fixture"))

    def query(sql, params, fetch):
        if "FOR SHARE" in sql:
            return [dict(revision=2, checked_at=datetime.now(timezone.utc), source="FastF1")]
        return [dict(timing=r, sector_1_ms=None, sector_2_ms=None, sector_3_ms=None) for r in rows]

    monkeypatch.setattr(race_playback, "query", query)
    manifest = race_playback._index("fixture")
    assert [lap.get("safety_car") for lap in manifest["laps"]] == [
        False, False, True, True, False, False, False, None,
    ]
