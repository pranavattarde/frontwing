"""Exercise the real race resolver, parser and answer composer using saved race results."""
import json
from pathlib import Path

import pytest

from app.agents.nlp_parser import parse_semantic_query
from app.agents.planner import synthesize_node
from app.core import session_resolver
from app.services import query_context


@pytest.fixture(scope="module")
def archive():
    root = Path(__file__).resolve().parents[2] / "frontend/public/archive"
    return {
        event["id"]: event
        for year in (2024, 2025, 2026)
        for event in json.loads((root / f"{year}.json").read_text(encoding="utf-8"))
    }


@pytest.mark.parametrize("venue", ["British", "Las Vegas", "Dutch"])
@pytest.mark.parametrize("edition", [2024, 2025, None])
def test_grid_answer_matches_public_classification(archive, venue, edition, monkeypatch):
    """A prior question in 2024 must not pin an undated request to that year."""
    def calendar(year):
        return [
            dict(season=str(year), round=str(event["round"]), raceName=event["name"],
                 Circuit=dict(circuitName=event["circuit"], circuitId=event["id"],
                              Location={"country": event["country"], "locality": event["circuit"]}))
            for event in archive.values() if event["year"] == year
        ]

    def lookup(year, name, *args, **kwargs):
        event = next(r for r in archive.values() if r["year"] == year and r["name"] == name)
        return dict(status="success", season=year, grand_prix=name, session_id=event["id"])

    for module in (session_resolver, query_context):
        monkeypatch.setattr(module, "get_current_f1_season", lambda: 2026)
        monkeypatch.setattr(module, "published_events", calendar)
    monkeypatch.setattr(session_resolver.SessionResolver, "_resolve_single_year", staticmethod(lookup))
    monkeypatch.setattr(query_context, "session_roster", lambda key: archive[key]["drivers"])
    question = f"Who finished P2 at the {str(edition) + ' ' if edition else ''}{venue} Grand Prix?"
    contract = parse_semantic_query(question, context={"season": 2024})
    event = archive[contract["entities"]["session_id"]]
    assert event["year"] == (edition or 2026)
    assert event["name"] == f"{venue} Grand Prix"
    rows = [{**d, "driver": d["first_name"] + " " + d["last_name"]} for d in event["drivers"]]
    result = dict(season=event["year"], grand_prix=event["name"], winner=rows[0]["driver"], classification=rows)
    answer = synthesize_node(dict(question=question, semantic_contract=contract, entities=contract["entities"],
                                  evidence={"race_results_tool": result}))["final_answer"]
    runner_up = next(row["driver"] for row in rows if row["position"] == 2)
    assert f"{runner_up} finished P2 in the {event['year']} {event['name']}" in answer
