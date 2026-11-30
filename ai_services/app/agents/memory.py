from typing import Any, Dict, List


def resolve_context(history: List[dict], question: str) -> Dict[str, Any]:
    """Resolve follow-ups using only the turns supplied by the authorized gateway."""
    past_session_id = None
    past_drivers = []
    past_team = None
    past_lap = None

    # 1. Harvest accumulated entities across previous turns in thread
    for exchange in history:
        past_ctx = exchange.get("context", {})
        if past_ctx.get("session_id") and not past_session_id:
            past_session_id = past_ctx["session_id"]
        if past_ctx.get("driver_id") and past_ctx["driver_id"] not in past_drivers:
            past_drivers.append(past_ctx["driver_id"])
        if past_ctx.get("comparative_driver_id") and past_ctx["comparative_driver_id"] not in past_drivers:
            past_drivers.append(past_ctx["comparative_driver_id"])
        if past_ctx.get("team") and not past_team:
            past_team = past_ctx["team"]
        if past_ctx.get("lap_number") and not past_lap:
            past_lap = past_ctx["lap_number"]

    from app.agents.planner import extract_entities
    current_entities = extract_entities(question)
    q_lower = question.lower()

    resolved_session_id = past_session_id
    resolved_driver_id = past_drivers[-1] if past_drivers else None
    resolved_comparative_driver_id = None
    resolved_team = past_team
    resolved_lap = past_lap

    # Direct explicit entity overrides
    if current_entities.get("grand_prix"):
        resolved_session_id = None

    if current_entities.get("drivers"):
        new_drv = current_entities["drivers"][0]
        if resolved_driver_id and new_drv != resolved_driver_id:
            if resolved_driver_id not in past_drivers:
                past_drivers.append(resolved_driver_id)
            resolved_comparative_driver_id = resolved_driver_id
            resolved_driver_id = new_drv
        else:
            resolved_driver_id = new_drv

    if current_entities.get("team"):
        resolved_team = current_entities["team"]



    # Conversational Follow-up Resolution Patterns:

    # Turn Pattern: "What about Verstappen?" / "What about [Driver]?"
    if "what about" in q_lower or "how about" in q_lower or "and " in q_lower:
        if current_entities.get("drivers"):
            target_drv = current_entities["drivers"][0]
            resolved_driver_id = target_drv
            if len(past_drivers) >= 1 and past_drivers[0] != target_drv:
                resolved_comparative_driver_id = past_drivers[0]
        elif "ferrari" in q_lower:
            resolved_team = "Ferrari"
            resolved_driver_id = "sainz"
        elif "mclaren" in q_lower:
            resolved_team = "McLaren"
            resolved_driver_id = "piastri"
        elif "red bull" in q_lower or "redbull" in q_lower:
            resolved_team = "Red Bull"
            resolved_driver_id = "verstappen"
        elif "mercedes" in q_lower:
            resolved_team = "Mercedes"
            resolved_driver_id = "russell"
        elif "alpine" in q_lower:
            resolved_team = "Alpine"
            resolved_driver_id = "ocon"

    # Turn Pattern: "Compare them." / "Compare"
    if "compare" in q_lower or "compare them" in q_lower or "versus" in q_lower:
        # Resolve team-to-driver for comparative queries (e.g. "Compare this to McLaren")
        _team_driver_map = {
            "mclaren": "piastri",
            "ferrari": "sainz",
            "red bull": "verstappen",
            "mercedes": "russell",
            "alpine": "ocon",
            "aston martin": "alonso",
        }
        for team_kw, team_drv in _team_driver_map.items():
            if team_kw in q_lower and not current_entities.get("drivers"):
                resolved_comparative_driver_id = resolved_driver_id
                resolved_driver_id = team_drv
                resolved_team = team_kw.title()
                break
        if not resolved_comparative_driver_id and len(past_drivers) >= 2:
            resolved_driver_id = past_drivers[0]
            resolved_comparative_driver_id = past_drivers[1]
        elif not resolved_comparative_driver_id and len(past_drivers) == 1 and resolved_driver_id:
            resolved_comparative_driver_id = past_drivers[0]

    # Turn Pattern: "Show telemetry." / "Telemetry"
    if "telemetry" in q_lower or "show telemetry" in q_lower:
        if not resolved_driver_id and past_drivers:
            resolved_driver_id = past_drivers[-1]
        if len(past_drivers) >= 2:
            resolved_driver_id = past_drivers[0]
            resolved_comparative_driver_id = past_drivers[1]

    return {
        "session_id": resolved_session_id,
        "driver_id": resolved_driver_id,
        "comparative_driver_id": resolved_comparative_driver_id,
        "team": resolved_team,
        "lap_number": resolved_lap,
        "past_drivers": past_drivers
    }
