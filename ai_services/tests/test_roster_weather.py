"""Check the public roster path without an upstream or database connection."""
import pytest

from app.core import db
from app.services import ghost_battle_service


@pytest.mark.parametrize("weather", [None, {
    "samples": 176, "rain": True, "air": [23, 26.3], "track": [27.2, 48.3],
}])
def test_published_roster_includes_only_this_sessions_weather(monkeypatch, weather):
    session = "2023_monaco_gp_race"
    calls = []

    def read(sql, params, fetch):
        assert fetch and params == (session,)
        calls.append(sql)
        if "published_race_sync" in sql:
            assert "w.session_id = p.session_id" in sql
            assert "HAVING count(*) > 0" in sql
            return [{"weather": weather}]
        assert "FROM race_results" in sql
        return [{"driver_code": "ALO", "driver_id": "alonso", "driver_num": 14,
                 "team_name": "Aston Martin", "position": 2}]

    monkeypatch.setattr(db, "execute_query", read)
    monkeypatch.setattr(ghost_battle_service.fastf1, "get_session", lambda *a: pytest.fail("unexpected network request"))
    roster = ghost_battle_service.get_drivers_teams(session)
    assert roster["weather"] == weather
    assert roster["drivers"][0]["code"] == "ALO"
    assert len(calls) == 2
