from app.agents.planner import run_ai_race_engineer
from app.tools.registry import tool_registry


def test_comparison_classifies_only_named_drivers():
    answer = run_ai_race_engineer("Compare Norris and Raikkonen at the 2024 British GP")
    assert answer["tools_used"] == ["race_results_tool"]
    assert "Norris was classified P" in answer["final_answer"]
    assert "Räikkönen does not appear" in answer["final_answer"]


def test_ambiguous_first_name():
    answer = run_ai_race_engineer("Compare Verstappen vs Kimi at the Las Vegas GP")
    assert answer["needs_clarification"] and answer["tools_used"] == []
    assert "Kimi Antonelli or Kimi Räikkönen" in answer["final_answer"]


def test_pending_trace_survives_graph_and_api_response(monkeypatch):
    def pending(args):
        return {"status": "backfilling", "session_id": args["session_id"],
                "job": {"session_id": args["session_id"]}, "progress_pct": 21, "stage": "Fetching laps"}

    monkeypatch.setattr(tool_registry.get_tool("telemetry_tool"), "execute", pending)
    answer = run_ai_race_engineer("Compare Norris and Hamilton telemetry at the 2024 British GP")
    assert answer["status"] == "backfilling"
    assert answer["session_id"] == "2024_british_gp_race"
    assert answer["stage"] == "Fetching laps" and answer["progress_pct"] == 21
