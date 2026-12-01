import pytest

from app.agents.nlp_parser import parse_semantic_query
from app.agents.strategy_planner import run_strategy_planner
from app.core import session_resolver
from app.services import query_context


def person(key, first, last, code):
    return dict(id=key, first_name=first, last_name=last, code=code)


def race(year):
    return {"season": str(year), "round": "7", "raceName": "Las Vegas Grand Prix",
            "Circuit": {"circuitName": "Las Vegas Strip", "circuitId": "vegas",
                        "Location": {"locality": "Las Vegas"}}}


@pytest.fixture
def events(monkeypatch):
    # Two editions share a first name but have different entrants.
    first, last = 2030, 2031
    calendar = {year: [race(year)] for year in (first, last)}
    grids = {
        first: [person("max", "Max", "Verstappen", "VER"), person("rai", "Kimi", "Räikkönen", "RAI")],
        last: [person("max", "Max", "Verstappen", "VER"), person("ant", "Andrea Kimi", "Antonelli", "ANT"),
               person("a", "Sam", "Porter", "POR"), person("b", "Sam", "Núñez", "NUN")],
    }
    for module in (session_resolver, query_context):
        monkeypatch.setattr(module, "get_current_f1_season", lambda: last + 1)
        monkeypatch.setattr(module, "published_events", lambda year: calendar.get(year, []))
    def load(year, gp, clean, kind, load_telemetry=False):
        return {"status": "success", "season": year, "grand_prix": gp, "session_id": str(year)} if year in grids else None
    monkeypatch.setattr(session_resolver.SessionResolver, "_resolve_single_year", staticmethod(load))
    monkeypatch.setattr(query_context, "session_roster", lambda sid: grids[int(sid)])
    return grids


def test_unpinned_race_and_word_order(events):
    c = parse_semantic_query("max vs kimi in las vegas", context={"season": 2024, "session_id": "unrelated"})
    assert c["entities"]["season"] == 2031
    assert c["comparison_drivers"] == ["Max Verstappen", "Andrea Kimi Antonelli"]
    assert c["intent"] == "comparison"
    assert not c["needs_clarification"]


@pytest.mark.parametrize("question", ["max vs kimi", "where did kimi finish?", "max vs kimi in las vegas"])
def test_unpinned_followup_never_inherits_prior_season(events, monkeypatch, question):
    old = {"season": 2030, "grand_prix": "Las Vegas Grand Prix", "session_id": "2030", "session_type": "Race"}
    monkeypatch.setattr(query_context, "session_metadata", lambda sid: old)
    contract = parse_semantic_query(question, context=old)
    assert contract["entities"]["season"] == 2031
    assert "Andrea Kimi Antonelli" in contract["comparison_drivers"]


def test_historical_edition_and_explicit_absent_name(events):
    assert parse_semantic_query("kimi vs max in 2030 Las Vegas")["comparison_drivers"][0] == "Kimi Räikkönen"
    assert parse_semantic_query("Max vs Kimi Raikkonen in Las Vegas")["comparison_drivers"][-1] == "Kimi Räikkönen"


def test_new_driver_codes_accents_and_shared_name(events):
    c = parse_semantic_query("Nun vs Porter at Las Vegas")
    assert list(c["entities"]["driver_ids_by_name"].values()) == ["b", "a"]
    assert parse_semantic_query("where did Nunez finish in Las Vegas?")["requested_driver"] == "Sam Núñez"
    c = parse_semantic_query("where did Sam finish in Las Vegas?")
    assert c["needs_clarification"]
    assert "Sam Núñez" in c["clarification"] and "Sam Porter" in c["clarification"]


def test_strategy_uses_same_event_and_driver(events, monkeypatch):
    import app.agents.strategy_planner as strategy
    monkeypatch.setattr(strategy, "run_strategy_analysis", lambda **args: args)
    answer = run_strategy_planner("how did kimi finish at Las Vegas?", context={"season": 2024, "driver_id": "max"})
    assert (answer["season"], answer["driver_id"]) == (2031, "ant")
    assert run_strategy_planner("analyze strategy at Las Vegas")["needs_clarification"]


def test_failed_latest_timing_never_selects_an_older_classification(events, monkeypatch):
    attempts = []
    def unavailable(year, *args, **kwargs):
        attempts.append(year)
    monkeypatch.setattr(session_resolver.SessionResolver, "_resolve_single_year", staticmethod(unavailable))
    resolution = session_resolver.SessionResolver.resolve_session("Las Vegas")
    assert resolution["status"] == "DATA_UNAVAILABLE"
    assert attempts == [2031]
