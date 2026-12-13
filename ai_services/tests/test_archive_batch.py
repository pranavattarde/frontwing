"""Offline checks for archive validation and preservation of legacy timed rows."""
import pandas as pd
import pytest

from app.ingestion import weekend
from app.services import history_archive as archive


def test_build_requires_matching_event_date_and_measured_laps():
    gp = dict(name="São Paulo Grand Prix", year=2025, event_date="2025-11-09",
              round=21, location="São Paulo", country="Brazil")
    laps = [("VER", 2, "00:01:15.476", False, True), ("NOR", 5, "00:01:13.402", True, False)]
    record = ("Brazilian Grand Prix", "2025-11-09 17:00:00+00:00", [{}] * 20, laps)
    result = archive.build_session(gp, record)
    assert result.laps.LapTime.max() == pd.Timedelta(milliseconds=75476)
    assert result.laps.Sector1Time.isna().all()
    assert result.laps.Stint.isna().all()
    assert result.laps.iloc[1].IsPitOut and result.laps.iloc[0].Deleted
    for change in ({"name": "Italian GP"}, {"event_date": "2025-12-09"}, {"year": 2024}):
        with pytest.raises(ValueError, match="scheduled race"):
            archive.build_session({**gp, **change}, record)
    with pytest.raises(ValueError, match="duplicate"):
        archive.build_session(gp, (*record[:3], laps + laps))


def test_archive_checksum_is_verified_before_parsing(monkeypatch):
    class Response:
        def __enter__(self):
            return self

        def __exit__(self, *args):
            pass

        def iter_content(self, size):
            yield b"untrusted"

    reply = Response()
    reply.raise_for_status = lambda: None
    reply.json = lambda: {"delayed_dumps": {"csv": {"file_size": 9, "file_hash": "0" * 64}}}
    monkeypatch.setattr(archive.requests, "get", lambda *args, **kwargs: reply)
    with pytest.raises(ValueError, match="integrity"):
        archive.download()


def test_duplicate_results_preserve_the_timed_identity_and_prior_revision(monkeypatch):
    queries = []
    monkeypatch.setattr(weekend, "query", lambda sql, params: queries.append((sql, params)))
    stored = [dict(id="first", code="TST", classified=True, timed=True),
              dict(id="alias", code="TST", classified=True, timed=False)]
    weekend.reconcile_aliases("session", {"TST": ("alias", None)}, stored)
    assert "classification_revisions" in queries[0][0]
    assert queries[1][1] == ("session", ["alias"])
    assert stored[0]["classified"] and not stored[1]["classified"]
    stored[1].update(classified=True, timed=True)
    with pytest.raises(ValueError, match="timed identities"):
        weekend.reconcile_aliases("session", {"TST": ("alias", None)}, stored)
    assert len(queries) == 2
