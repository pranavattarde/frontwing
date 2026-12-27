"""Deterministic contracts, with network and SQL isolated at the evidence boundary."""
import json

import pytest

from app.agents.nlp_parser import parse_semantic_query
from app.agents.planner import run_ai_race_engineer, synthesize_node
from app.core import session_resolver
from app.services import championship, query_context
from app.services.channel_summary import measured_channels


def race(year, number, venue):
    return {"season": str(year), "round": str(number), "raceName": venue+" Grand Prix",
            "Circuit": {"circuitName": venue+" Circuit", "circuitId": venue.lower(),
                        "Location": {"locality": venue}}}


@pytest.fixture(autouse=True)
def archive(monkeypatch):
    def calendar(year):
        return [race(year, 1, "Las Vegas"), race(year, 2, "Abu Dhabi")]

    for module in (championship, session_resolver, query_context):
        monkeypatch.setattr(module, "get_current_f1_season", lambda: 2032)
        monkeypatch.setattr(module, "published_events", calendar)
    monkeypatch.setattr(session_resolver.SessionResolver, "_resolve_single_year",
        staticmethod(lambda year, gp, *args, **kwargs:
                     {"season":year,"grand_prix":gp,"session_id":f"{year}-{gp}","status":"success"}))
    rows = [
        ("Max", "Verstappen", "VER", "Red Bull"),
        ("Andrea Kimi", "Antonelli", "ANT", "Mercedes"),
        ("Sergio", "Pérez", "PER", "Cadillac")]
    monkeypatch.setattr(query_context, "session_roster", lambda sid:[
        dict(id=code, code=code, first_name=given, last_name=last, team=team)
        for given, last, code, team in rows])
    return [{"position":i, "driver":given+" "+last,"code":code, "team":team, "points":i}
            for i,(given,last,code,team) in enumerate(rows,1)]


def answer(q, archive, telemetry=None):
    contract = parse_semantic_query(q)
    evidence = {"race_results_tool":{"season":2032,"grand_prix":"Abu Dhabi Grand Prix",
                                    "winner":archive[0]["driver"], "classification":archive}}
    if telemetry:
        evidence["telemetry_tool"] = telemetry
    return synthesize_node({"question":q, "semantic_contract":contract, "entities":contract["entities"],
                            "evidence":evidence})["final_answer"]


@pytest.mark.parametrize(("question","expected"), [
    ("Who finished P2 in the 2032 Abu Dhabi Grand Prix?", "Andrea Kimi Antonelli finished P2"),
    ("Who finished 2nd at Abu Dhabi?", "Andrea Kimi Antonelli finished P2"),
    ("P2?", "Andrea Kimi Antonelli finished P2"),
    ("Who was second?", "Andrea Kimi Antonelli finished P2"),
    ("Who won the last race?", "Max Verstappen won"),
    ("Where did Mercedes finish in Abu Dhabi?", "Andrea Kimi Antonelli (P2)"),
    ("List the Abu Dhabi classification", "P3 Sergio Pérez"),
    ("How many points did Mercedes get at Abu Dhabi?", "Mercedes scored 2 race points"),
    ("What was Max's brake pressure at Abu Dhabi?", "do not currently have verified data"),
    ("How much fuel did Max use at Abu Dhabi?", "do not currently have verified data"),
])
def test_results_are_specific(question, expected, archive):
    assert expected in answer(question, archive)


def test_latest_comparison_and_year_only(archive):
    c = parse_semantic_query("Compare Max vs Kimi per lap at Las Vegas", context={"season":2024})
    assert c["comparison_drivers"] == ["Max Verstappen","Andrea Kimi Antonelli"]
    assert c["entities"]["session_id"] == "2032-Las Vegas Grand Prix"
    c = parse_semantic_query("Max vs Kimi in 2031")
    assert c["entities"]["session_id"] == "2031-Abu Dhabi Grand Prix"
    assert not c["needs_clarification"]
    assert parse_semantic_query("Who sold the most t-shirts at Abu Dhabi?")["needs_clarification"]


def test_measured_samples_and_absent_channels(archive):
    channels = measured_channels([{"throttle":95, "brake":False}, {"throttle":10, "brake":True}])
    result = answer("Show Kimi's throttle and braking at Abu Dhabi", archive,
                    {"driver":"Kimi", "lap_number":9, "status":"success", "channels":channels})
    assert "1/2 samples" in result and "braking" in result and "won" not in result
    assert "speed data unavailable" in answer("Max speed at Abu Dhabi", archive,
                    {"driver":"Max", "lap_number":9, "status":"success", "channels":channels})


class Response:
    def __init__(self, year, number, entries):
        self.body = {"MRData":{"StandingsTable":{"StandingsLists":[{"season":year,"round":number,**entries}]}}}
    def __enter__(self):
        return self
    def __exit__(self,*args):
        pass
    def read(self):
        return json.dumps(self.body)


def test_standings_and_freshness(monkeypatch):
    def read(req,timeout):
        _, year, number, kind = req.full_url.rsplit("/",3)
        if "constructor" in kind:
            return Response(year,number,{"ConstructorStandings":[dict(position="1",wins="1",points="27",
                Constructor={"constructorId":"mclaren","name":"McLaren"})]})
        return Response(year,number,{"DriverStandings":[dict(position=str(n),points=str(53-n),wins="1",
            Driver={"driverId":code,"givenName":name,"familyName":family,"code":code})
            for n,(name,family,code) in enumerate([("Lando","Norris","NOR"),("Max","Verstappen","VER")],1)]})
    championship._table.cache_clear()
    monkeypatch.setattr(championship,"urlopen",read)
    result = run_ai_race_engineer("Who won the 2031 Drivers Championship?")
    assert "Lando Norris won" in result["final_answer"]
    assert "/2031/2/driverstandings.json" in result["sources"][0]["url"]
    assert "McLaren won" in run_ai_race_engineer("Who won the 2031 Constructors Championship?")["final_answer"]
    second = run_ai_race_engineer("Who was second in the 2031 Drivers Championship?")
    assert "P2 Max Verstappen" in second["final_answer"] and "Norris" not in second["final_answer"]
    monkeypatch.setattr(championship, "_final_round", lambda *args:3)
    assert "Norris won" not in run_ai_race_engineer("Who won the Drivers Championship?")["final_answer"]
    monkeypatch.setattr(championship, "_final_round", lambda *args:2)
    assert "Norris won" in run_ai_race_engineer("Who won the Drivers Championship?")["final_answer"]
    result = run_ai_race_engineer("How many points did Max score this season?")
    assert result["season"] == 2032 and "P2 Max Verstappen" in result["final_answer"]
    assert "Norris" not in result["final_answer"]
    result = run_ai_race_engineer("How many points did Max score in 2031?")
    assert result["season"] == 2031 and "P2 Max Verstappen" in result["final_answer"]
    assert not championship.championship_request("How many points did Max score at Abu Dhabi in 2031?")
    assert not championship.championship_request("How many points did Max score in Abu Dhabi this season?")
    result = run_ai_race_engineer("What were the driver standings after Las Vegas?")
    assert result["evidence"]["standings"]["round"] == 1
    championship._table.cache_clear()


def test_standings_reject_wrong_year(monkeypatch):
    monkeypatch.setattr(championship,"urlopen",lambda *a,**k: Response(2024,2,{}))
    result = run_ai_race_engineer("Who won the 2030 drivers championship?")
    assert result["status"] == "DATA_UNAVAILABLE" and not result["evidence"]


def test_complete_position_query_without_model(monkeypatch, archive):
    from app.core import db
    from app.tools import adapters
    monkeypatch.setattr(db, "execute_query", lambda *args, **kw: [])
    from app.core import entity_resolver
    monkeypatch.setattr(entity_resolver, "execute_query", lambda *args, **kw: [])
    def read(sql, params, fetch):
        assert params == ("2032-Abu Dhabi Grand Prix",)
        if "SELECT 1 FROM sessions" in sql:
            return [{}]
        if "SELECT r.name, r.year" in sql:
            return [{"year":2032, "name":"Abu Dhabi Grand Prix"}]
        assert "FROM race_results" in sql
        return [dict(row, first_name=row["driver"].rsplit(" ",1)[0], last_name=row["driver"].split()[-1],
                     constructor_name=row["team"], driver_id=row["code"]) for row in archive]
    monkeypatch.setattr(adapters, "execute_query", read)
    result = run_ai_race_engineer("Who finished P2 in the 2032 Abu Dhabi Grand Prix?")
    assert "Andrea Kimi Antonelli finished P2" in result["final_answer"]
    assert result["tools_used"] == ["race_results_tool"]
    assert result["session_id"] == "2032-Abu Dhabi Grand Prix"


def test_sector_ties_and_millisecond_difference():
    from app.tools.adapters import TelemetryTool
    result = TelemetryTool()._generate_comparative_telemetry_analysis(
        "Example GP", 2032, "A", 2, 90, 30,30,30,[], "B",3,90.001,30,30.001,30,[])
    assert "0.001s quicker" in result["executive_summary"]
    assert result["driver_a_stronger_sectors"] == ["S2"]
    assert result["driver_b_stronger_sectors"] == []
    assert "throttle" not in result["textual_analysis"]


def test_event_specific_constructor_names(archive, monkeypatch):
    archive[0]["team"] = "Racing Bulls"
    roster = query_context.session_roster("2032-Abu Dhabi Grand Prix")
    roster[0]["team"] = "Racing Bulls"
    monkeypatch.setattr(query_context, "session_roster", lambda sid: roster)
    assert "Racing Bulls scored 1 race point in" in answer("How many points did RB score at Abu Dhabi?", archive)


@pytest.mark.parametrize("question", [
    "Who won the latest F1 GP?", "Who won the most recent F1 race?",
    "Who won the last Formula 1 Grand Prix?", "Who won the latest race?",
])
def test_explicit_latest_replaces_saved_venue_and_drivers(question):
    from app.agents.planner import plan_node
    old = {"grand_prix": "Las Vegas Grand Prix", "season": 2024, "session_id": "old",
           "drivers": ["Max Verstappen", "Andrea Kimi Antonelli"]}
    plan = plan_node({"question": question, "context": old, "session_id": "old", "driver_id": "VER"})
    assert plan["session_id"] == "2032-Abu Dhabi Grand Prix"
    assert plan["entities"]["drivers"] == []
    assert "session_id=2032-Abu Dhabi Grand Prix" in plan["plan"][0]
    assert "driver_id=" not in plan["plan"][0]


@pytest.mark.parametrize(("question", "metric"), [
    ("When did Max pit?", "pit_stops"),
    ("What lap did Kimi box?", "pit_stops"),
    ("What was Kimi’s tyre strategy?", "pit_stops"),
    ("What position did Kimi get?", "finishing_position"),
    ("Did Max pit on lap 10?", "pit_stops"),
    ("What if Max pitted on lap 10?", "simulation"),
])
def test_driver_question_uses_latest_classification(question, metric):
    contract = parse_semantic_query(question)
    assert contract["entities"]["session_id"] == "2032-Abu Dhabi Grand Prix"
    assert contract["requested_metric"] == metric


def test_followup_preserves_requested_fact_but_uses_new_driver():
    history = [{"question": "How many points did Kimi score at Las Vegas?",
                "context": {"drivers": ["Andrea Kimi Antonelli"], "grand_prix": "Las Vegas Grand Prix"}}]
    c = parse_semantic_query("What about Max?", history=history)
    assert c["requested_metric"] == "points" and c["requested_driver"] == "Max Verstappen"
    assert c["entities"]["session_id"] == "2032-Las Vegas Grand Prix"
    c = parse_semantic_query("Compare him with Max", history=history)
    assert c["comparison_drivers"] == ["Andrea Kimi Antonelli", "Max Verstappen"]


def test_sprint_does_not_fall_back_to_a_race(monkeypatch):
    monkeypatch.setattr(query_context, "latest_weekend_session", lambda year, kind: None)
    result = parse_semantic_query("Who won the latest sprint?", context={"grand_prix": "Las Vegas"})
    assert result["needs_clarification"] and not result["entities"]["session_id"]


def test_calendar_outage_only_selects_saved_classification(monkeypatch):
    def offline(_):
        raise OSError("not available")
    monkeypatch.setattr(query_context, "published_events", offline)
    monkeypatch.setattr(query_context, "execute_query", lambda *args, **kwargs: [
        {"session_id": "latest-saved", "season": 2032, "grand_prix": "Test GP", "session_type": "Race"}
    ])
    assert parse_semantic_query("Who won the last race?")["entities"]["session_id"] == "latest-saved"


def test_strategy_stop_question_uses_evidence_without_simulating(monkeypatch):
    from app.agents import strategy_planner as strategy
    class Record:
        def execute(self, args):
            assert args["driver_id"] == "ANT"
            return {"actual_stints": [{"compound": "SOFT"}, {"compound": "HARD"}],
                    "actual_pit_stops": [{"lap": 9, "compound_in": "SOFT", "compound_out": "HARD"}]}
    monkeypatch.setattr(strategy.tool_registry, "get_tool", lambda name: {"strategy_tool": Record()}[name])
    result = strategy.run_strategy_planner("When did Kimi pit?")
    assert "lap 9 (SOFT to HARD)" in result["final_answer"]
    assert result["query_type"] == "pit_stop_timing"
    assert "simulat" not in result["final_answer"]


def test_unknown_stops_do_not_fabricate_a_stop():
    from app.services.pit_record import describe_stops
    missing = describe_stops("Max", 2032, "Test GP", {})
    assert "No pit stop timing" in missing and "lap 20" not in missing


def test_relative_strategy_request_does_not_guess_a_lap():
    from app.agents.strategy_planner import parse_scenario_pit_lap
    assert parse_scenario_pit_lap("What if he boxed two laps earlier?", 32) == 30
    assert parse_scenario_pit_lap("What if he used softs at 2032 Monza?", 32) == 32


def test_sector_comparison_uses_recorded_laps_without_trace_download(monkeypatch, archive):
    from app.core import db, entity_resolver
    from app.tools import adapters
    from app.agents.planner import plan_node
    monkeypatch.setattr(db, "execute_query", lambda *args, **kw: [])
    monkeypatch.setattr(entity_resolver, "execute_query", lambda *args, **kw: [])
    monkeypatch.setattr(query_context, "timing_driver_ids", lambda session, driver: [driver.upper()])

    def read(sql, params, fetch):
        if "SELECT 1 FROM sessions" in sql:
            return [{}]
        if "SELECT r.name, r.year" in sql:
            return [{"year": 2032, "name": "Abu Dhabi Grand Prix"}]
        if "FROM race_results" in sql:
            return [dict(row, first_name=row["driver"].rsplit(" ", 1)[0], last_name=row["driver"].split()[-1],
                         constructor_name=row["team"], driver_id=row["code"]) for row in archive]
        if "FROM laps" in sql:
            drv = params[1][0]
            return [dict(driver_id=drv, lap_number=11 if drv == "VER" else 15,
                         lap_time_ms=90555 if drv == "VER" else 90340,
                         sector_1_ms=30200, sector_2_ms=30000,
                         sector_3_ms=30355 if drv == "VER" else None)]
        if "FROM drivers" in sql:
            return [{"first_name": "Max", "last_name": "Verstappen"} if params[0] == "VER"
                    else {"first_name": "Andrea Kimi", "last_name": "Antonelli"}]
        raise AssertionError(sql)

    monkeypatch.setattr(adapters, "execute_query", read)
    question = "Compare Max and Kimi's fastest laps, including sector times"
    result = run_ai_race_engineer(question)
    assert "Antonelli was 0.215s quicker" in result["final_answer"]
    assert "Verstappen 30.355s" in result["investigation_report"]["Telemetry Findings"]
    assert "Antonelli unavailable" in result["investigation_report"]["Telemetry Findings"]
    for query in ["Compare Max and Kimi telemetry", "Max speed on lap 8", "Show Kimi braking on lap 9"]:
        plan = plan_node({"question": query})["plan"]
        assert any("telemetry_tool" in step for step in plan)
        assert all("timing_only" not in step for step in plan)
