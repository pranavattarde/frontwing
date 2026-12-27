"""Factual tyre changes shared by the race and strategy workspaces."""


def describe_stops(driver, season, grand_prix, evidence):
    event = f"{season} {grand_prix}"
    stints = evidence.get("actual_stints") or []
    changes = evidence.get("actual_pit_stops") or []
    stops = []
    for change in changes:
        lap = change.get("lap") or change.get("lap_number")
        if not lap:
            continue
        pair = (change.get("compound_in"), change.get("compound_out"))
        detail = f" ({pair[0]} to {pair[1]})" if all(pair) else ""
        stops.append(f"lap {lap}{detail}")
    if not stops:
        if len(stints) == 1:
            compound = stints[0].get("compound") or "unknown compound"
            return f"{driver} has one recorded stint ({compound}) at the {event}. No tyre change is recorded."
        return f"No pit stop timing is available for {driver} at the {event}."
    check = evidence.get("openf1_cross_check") or {}
    source = ("OpenF1 confirms the pit laps." if check.get("status") == "verified"
              else "Pit laps are inferred from the recorded tyre stints.")
    if check.get("status") == "discrepancy":
        source += " OpenF1 reports different pit timing."
    noun = "stop" if len(stops) == 1 else "stops"
    return f"{driver} at the {event} had {len(stops)} pit {noun} on {', '.join(stops)}. {source}"
