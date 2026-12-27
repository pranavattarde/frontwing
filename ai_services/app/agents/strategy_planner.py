"""
Strategy Planner - Dedicated, isolated planner for FrontWing Strategy Engineer.

This module provides focused strategy analysis and what-if counterfactual simulations.
It has zero knowledge of pure race results, pure telemetry, or general RAG intents.
All numeric claims are strictly derived from real tool executions (RaceResultsTool,
ScoringTool, StrategyTool, SimulationTool).
"""

import re
import time
from typing import Dict, Any, List, Optional

from app.core.logger import logger
from app.tools.registry import tool_registry
from app.simulation.simulation_engine import prepare_simulation, run_strategy_simulation
from app.agents.nlp_parser import parse_semantic_query

try:
    from langsmith import traceable
except ImportError:
    def traceable(*args, **kwargs):
        def decorator(f):
            return f
        return decorator


# Unmodeled vehicle dynamics and setup parameters that SimulationTool cannot simulate
UNMODELED_VARIABLES = [
    "late braking", "braking later", "brake later", "braking point", "brake bias",
    "brake balance", "braking technique", "front wing", "rear wing", "wing angle",
    "flap angle", "downforce", "aero setup", "aerodynamics", "engine mode",
    "deployment mode", "ers", "kers", "party mode", "power mode", "tyre pressure",
    "tire pressure", "suspension", "camber", "toe", "ride height", "ballast",
    "gear ratio", "steering angle", "slipstream", "drs train", "fuel mixture",
    "fuel mix", "clutch release", "start reaction", "throttle map"
]

ORDINAL_WORD_MAP = {
    'first': 1, 'second': 2, 'third': 3, 'fourth': 4, 'fifth': 5,
    'sixth': 6, 'seventh': 7, 'eighth': 8, 'ninth': 9, 'tenth': 10,
    'eleventh': 11, 'twelfth': 12, 'thirteenth': 13, 'fourteenth': 14, 'fifteenth': 15,
    'sixteenth': 16, 'seventeenth': 17, 'eighteenth': 18, 'nineteenth': 19, 'twentieth': 20,
    'twenty-first': 21, 'twenty-second': 22, 'twenty-third': 23, 'twenty-fourth': 24, 'twenty-fifth': 25,
    'twenty-sixth': 26, 'twenty-seventh': 27, 'twenty-eighth': 28, 'twenty-ninth': 29, 'thirtieth': 30
}


def parse_scenario_pit_lap(question: str, actual_pit_lap: int = 20) -> int:
    """
    Parses target pit lap from user query.
    Strictly distinguishes between relative offsets (adjusting from actual_pit_lap or prior turn)
    and absolute lap numbers (including ordinals like '2nd lap' -> 2, 'on the second lap' -> 2).
    """
    q_lower = question.lower().strip()

    # Resolve common spoken offsets before looking for an absolute lap.
    words = ("one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten")
    for value, word in enumerate(words, 1):
        q_lower = re.sub(rf"\b{word}(?=\s+laps?\b)", str(value), q_lower)

    # 1. Strict relative check: 'N laps earlier/before/sooner' or 'N laps later/after'
    rel_earlier = re.search(r'(\d+)\s+laps?\s+(?:earlier|before|sooner)', q_lower) or re.search(r'(?:earlier|sooner)\s+by\s+(\d+)\s+laps?', q_lower)
    rel_later = re.search(r'(\d+)\s+laps?\s+(?:later|after)', q_lower) or re.search(r'(?:later)\s+by\s+(\d+)\s+laps?', q_lower)

    if rel_earlier:
        offset = int(rel_earlier.group(1))
        return max(1, actual_pit_lap - offset)
    if rel_later:
        offset = int(rel_later.group(1))
        return actual_pit_lap + offset

    # 2. Ordinal digits with suffix: e.g. '2nd', '2nd lap', 'on 2nd lap only', 'the 15th lap'
    ord_digit = re.search(r'\b(\d+)(?:st|nd|rd|th)\b', q_lower)
    if ord_digit:
        return int(ord_digit.group(1))

    # 3. Ordinal words: e.g. 'second lap', 'on the third lap'
    ord_word_pattern = r'\b(' + '|'.join(ORDINAL_WORD_MAP.keys()) + r')\b'
    ord_word = re.search(ord_word_pattern, q_lower)
    if ord_word:
        return ORDINAL_WORD_MAP[ord_word.group(1)]

    # 4. Standard explicit lap: e.g. 'lap 18', 'on lap 24', 'box on lap 30', 'pitted 25'
    abs_match = re.search(r'\b(?:lap|box\s+(?:on|at)?|pitted\s+(?:on|at)?|on\s+lap)\s*(\d+)\b', q_lower)
    if abs_match:
        return int(abs_match.group(1))

    # 5. 'on 18', 'at 25'
    prep_match = re.search(r'\b(?:on|at)\s+(\d{1,2})\b', q_lower)
    if prep_match:
        return int(prep_match.group(1))

    # 6. Isolated 1-2 digit number
    num_match = re.search(r'\b(\d{1,2})\b', q_lower)
    if num_match:
        return int(num_match.group(1))

    return actual_pit_lap


def classify_strategy_query(question: str) -> str:
    """Classifies incoming strategy query into exactly 'strategy_whatif' or 'strategy_analysis'."""
    q_lower = question.lower().strip()
    
    if re.match(r"^(?:when |did |how many |which lap |what lap )", q_lower):
        return "strategy_analysis"

    # What-if indicators
    whatif_patterns = [
        r"\bwhat\s+if\b",
        r"\bsimulate\b",
        r"\bwhat\s+happens?\s+if\b",
        r"\bcould\s+.*\s+(?:have\s+)?pitted\b",
        r"\bif\s+.*\s+pitted\b",
        r"\bif\s+.*\s+boxed\b",
        r"\bif\s+.*\s+stopped\b",
        r"\b(?:earlier|later)\s+(?:pit\s+stop|pit|stop)\b",
        r"\b\d+\s+laps?\s+(?:earlier|later)\b",
        r"\balternative\s+(?:lap|pit|strategy)\b",
        r"\bpit\s+(?:on\s+)?lap\s+\d+\b",
        r"\bbox\s+(?:on\s+)?lap\s+\d+\b",
        r"\bswitch\s+to\s+(?:soft|medium|hard|inters?|wets?)\b"
    ]
    for pattern in whatif_patterns:
        if re.search(pattern, q_lower):
            return "strategy_whatif"
            
    return "strategy_analysis"


def detect_unmodeled_variable(question: str) -> Optional[str]:
    """Checks if user's scenario references variables not modeled by SimulationTool."""
    q_lower = question.lower()
    for var in sorted(UNMODELED_VARIABLES, key=lambda x: len(x), reverse=True):
        if re.search(r"\b" + re.escape(var) + r"\b", q_lower):
            return var
    return None


def first_tyre_change(stops, stints):
    if stops and stops[0].get("lap") and stops[0].get("compound_out"):
        return int(stops[0]["lap"]), stops[0]["compound_out"]
    if len(stints) > 1 and stints[0].get("end_lap") and stints[1].get("compound"):
        return int(stints[0]["end_lap"]), stints[1]["compound"]
    return None, None


@traceable(name="strategy_analysis_node", run_type="chain", tags=["strategy-engineer"])
def run_strategy_analysis(
    question: str,
    session_id: str,
    driver_id: str,
    driver_name: str,
    grand_prix: str,
    season: int
) -> Dict[str, Any]:
    """
    Executes a comprehensive strategy analysis report for a named driver/session:
    1. Gathers real classification from RaceResultsTool.
    2. Gathers real stint and pit history from StrategyTool.
    3. Gathers real performance scores from ScoringTool.
    4. Evaluates plausible counterfactual simulations (+/- 3, 5, 8 laps + compound alternatives)
       using SimulationTool and picks the single best real simulation run.
    5. Synthesizes a 4-section report with zero fabricated numbers.
    """
    logger.info(f"[StrategyPlanner] Running strategy analysis for {driver_name} ({driver_id}) at {session_id}")
    
    # 1. Race Results
    race_results_tool = tool_registry.get_tool("race_results_tool")
    results_payload = race_results_tool.execute({"session_id": session_id})
    classification = results_payload.get("classification", []) if isinstance(results_payload, dict) else []

    driver_result = next((r for r in classification if r.get("driver_id") == driver_id or
                          (not r.get("driver_id") and r.get("driver") == driver_name)), None)

    def unavailable(detail):
        return {"status": "data_unavailable", "query_type": "strategy_analysis",
                "session_id": session_id, "grand_prix": grand_prix, "season": season,
                "driver_id": driver_id, "driver_name": driver_name, "message": detail,
                "executive_summary": detail}

    if not driver_result:
        return unavailable(f"No classification for {driver_name} is available at the {season} {grand_prix}.")
    prepared = prepare_simulation(session_id, driver_id)
    if not prepared:
        return unavailable(f"{driver_name} is listed in the {season} {grand_prix} classification. "
                           "The recorded laps and stints needed for a strategy simulation are unavailable.")

    # Extract actual classification
    grid_pos = driver_result.get("grid", driver_result.get("grid_position"))
    finish_pos = driver_result.get("position")
    finish_status = driver_result.get("status") or "status unavailable"
    points = float(driver_result["points"])
    laps_completed = driver_result.get("laps_completed")
    distance = f" over {laps_completed} laps" if laps_completed else ""
    constructor = driver_result.get("team") or driver_result.get("constructor_name") or "Team"

    pos_delta = (grid_pos - finish_pos) if (grid_pos is not None and finish_pos is not None) else 0

    # 2. Strategy Tool (Actual Stints and Pit Stops)
    strategy_tool = tool_registry.get_tool("strategy_tool")
    strat_payload = strategy_tool.execute({"session_id": session_id, "driver_id": driver_id})
    actual_stints = strat_payload.get("actual_stints", []) if isinstance(strat_payload, dict) else []
    actual_pit_stops = strat_payload.get("actual_pit_stops", []) if isinstance(strat_payload, dict) else []
    openf1_cross_check = strat_payload.get("openf1_cross_check") if isinstance(strat_payload, dict) else None
    if not openf1_cross_check and actual_pit_stops:
        try:
            from app.ingestion.openf1_collector import openf1_collector
            openf1_cross_check = openf1_collector.cross_check_pit_stops(session_id, driver_id, actual_pit_stops)
        except Exception as o1_err:
            logger.warning(f"[StrategyPlanner] OpenF1 cross-check failed: {o1_err}")

    # 3. Scoring Tool (Scores explaining the delta between grid and finish)
    scoring_tool = tool_registry.get_tool("scoring_tool")
    scores = scoring_tool.execute({"session_id": session_id, "driver_id": driver_id})
    if not isinstance(scores, dict) or scores.get("status") == "missing_data":
        return unavailable(f"Scoring data for {driver_name} at the {season} {grand_prix} is unavailable.")

    strat_score = float(scores.get("strategy_score", 0.0))
    pace_score = float(scores.get("pace_score", 0.0))
    tire_score = float(scores.get("tire_score", 0.0))
    pit_score = float(scores.get("pitstop_score", 0.0))
    exec_score = float(scores.get("execution_score", 0.0))
    composite_score = float(scores.get("composite_score", 0.0))

    # 4. Counterfactual Simulation Search
    # Candidate alternative pit laps (+/- 3, 5, 8 laps from actual stop) and compound options
    primary_pit_lap, actual_compound_out = first_tyre_change(actual_pit_stops, actual_stints)
    if primary_pit_lap is None:
        return unavailable(f"No recorded tyre change for {driver_name} at the {season} {grand_prix} "
                           "is available for a pit timing comparison.")
    total_race_laps = prepared["total_laps"]
    offsets = [-8, -5, -3, 3, 5, 8]
    
    # Alternate compounds to try
    compound_options = [actual_compound_out]
    if actual_compound_out == "HARD":
        compound_options.append("MEDIUM")
    elif actual_compound_out == "MEDIUM":
        compound_options.append("HARD")
    else:
        compound_options.append("HARD")

    candidate_results = []
    for offset in offsets:
        cand_lap = primary_pit_lap + offset
        if cand_lap < 2 or cand_lap > (total_race_laps - 3):
            continue
        for cand_compound in compound_options:
            try:
                sim_res = run_strategy_simulation(session_id, driver_id, cand_lap, cand_compound,
                                                  prepared=prepared, save_to_db=False)
                sim_p = sim_res.get("projected_finishing_position") or sim_res.get("simulated_finish_position")
                if isinstance(sim_res, dict) and sim_p is not None:
                    sim_p = int(sim_p)
                    act_p = int(sim_res.get("actual_finishing_position") or sim_res.get("actual_finish_position") or finish_pos or sim_p)
                    net_ms = float(sim_res.get("simulated_net_time_gain_ms", 0.0))
                    net_s = round(net_ms / 1000.0, 2)
                    candidate_results.append({
                        "simulated_pit_lap": cand_lap,
                        "target_compound": cand_compound,
                        "simulated_finish_position": sim_p,
                        "actual_finish_position": act_p,
                        "projected_position_change": act_p - sim_p,
                        "net_time_delta_s": net_s,
                        "undercut_gain_s": round(float(sim_res.get("undercut_gain", 0.0)), 2),
                        "traffic_loss_s": round(float(sim_res.get("traffic_loss", 0.0)), 2),
                        "pit_loss_s": round(float(sim_res["run_parameters"]["pit_loss"]), 2),
                        "raw_simulation": sim_res
                    })
            except Exception as sim_err:
                logger.debug(f"[StrategyPlanner] Candidate simulation (lap {cand_lap}, {cand_compound}) skipped: {sim_err}")

    # Pick best simulated alternative:
    # 1. Best simulated finishing position (lower number is better: P1 < P2)
    # 2. Tie-breaker: Highest net time delta in seconds (more positive gain)
    suggested_alternative = None
    if candidate_results:
        candidate_results.sort(key=lambda c: (c["simulated_finish_position"], -c["net_time_delta_s"]))
        best = candidate_results[0]
        raw_sim = best.get("raw_simulation") or {}
        suggested_alternative = {
            "simulated_pit_lap": best["simulated_pit_lap"],
            "actual_pit_lap": primary_pit_lap,
            "target_compound": best["target_compound"],
            "actual_compound": actual_compound_out,
            "simulated_finish_position": best["simulated_finish_position"],
            "actual_finish_position": best["actual_finish_position"],
            "projected_position_change": best["projected_position_change"],
            "net_time_delta_s": best["net_time_delta_s"],
            "undercut_gain_s": best["undercut_gain_s"],
            "traffic_loss_s": best["traffic_loss_s"],
            "pit_loss_s": best["pit_loss_s"],
            "candidates_evaluated": len(candidate_results),
            "actual_total_time_seconds": raw_sim.get("actual_total_time_seconds"),
            "projected_total_time_seconds": raw_sim.get("projected_total_time_seconds"),
            "actual_lap_times": raw_sim.get("actual_lap_times") or [],
            "simulated_lap_times": raw_sim.get("simulated_lap_times") or [],
            "actual_stints": raw_sim.get("run_parameters", {}).get("actual_stints") or actual_stints,
            "simulated_stints": raw_sim.get("run_parameters", {}).get("stints") or []
        }
    else:
        return unavailable(f"No valid pit strategy simulation could be calculated for {driver_name} "
                           f"at the {season} {grand_prix}.")

    sim_laps_formatted = []
    for idx, l in enumerate(suggested_alternative.get("simulated_lap_times") or []):
        if isinstance(l, dict):
            sim_laps_formatted.append(l)
        else:
            lap_num = idx + 1
            comp = suggested_alternative["actual_compound"] if lap_num < suggested_alternative["simulated_pit_lap"] else suggested_alternative["target_compound"]
            sim_laps_formatted.append({
                "lap_number": lap_num,
                "lap_time": round(float(l), 3),
                "compound": comp,
                "is_pit_lap": lap_num == suggested_alternative["simulated_pit_lap"]
            })

    act_pit_laps = [p["lap"] for p in actual_pit_stops] if actual_pit_stops else [suggested_alternative["actual_pit_lap"]]
    act_laps_formatted = []
    for idx, l in enumerate(suggested_alternative.get("actual_lap_times") or []):
        if isinstance(l, dict):
            act_laps_formatted.append({
                "lap_number": int(l.get("lap_number", idx + 1)),
                "lap_time": round(float(l.get("lap_time", 0.0)), 3),
                "compound": str(l.get("compound", suggested_alternative.get("actual_compound", "HARD"))).upper(),
                "is_pit_lap": int(l.get("lap_number", idx + 1)) in act_pit_laps
            })
        else:
            act_laps_formatted.append({
                "lap_number": idx + 1,
                "lap_time": round(float(l), 3),
                "compound": suggested_alternative.get("actual_compound", "HARD"),
                "is_pit_lap": (idx + 1) in act_pit_laps
            })

    telemetry_comparison = {
        "driver_name": driver_name,
        "driver_id": driver_id,
        "scenario_label": f"Suggested: Pit Lap {suggested_alternative['simulated_pit_lap']} ({suggested_alternative['target_compound']}) instead of Lap {suggested_alternative['actual_pit_lap']} ({suggested_alternative['actual_compound']})",
        "actual": {
            "finish_position": finish_pos or suggested_alternative["actual_finish_position"],
            "total_time_seconds": suggested_alternative.get("actual_total_time_seconds"),
            "pit_laps": act_pit_laps,
            "compounds": [s.get("compound") for s in actual_stints] if actual_stints else [suggested_alternative["actual_compound"]],
            "stints": actual_stints,
            "lap_times": act_laps_formatted,
            "traffic_loss_s": suggested_alternative.get("traffic_loss_s", 0.0)
        },
        "simulated": {
            "finish_position": suggested_alternative["simulated_finish_position"],
            "position_change": suggested_alternative["projected_position_change"],
            "total_time_seconds": suggested_alternative.get("projected_total_time_seconds"),
            "pit_laps": [suggested_alternative["simulated_pit_lap"]],
            "compounds": [s.get("compound") for s in suggested_alternative.get("simulated_stints", [])] or [suggested_alternative["target_compound"]],
            "stints": suggested_alternative.get("simulated_stints", []),
            "lap_times": sim_laps_formatted,
            "net_time_delta_s": suggested_alternative["net_time_delta_s"],
            "undercut_gain_s": suggested_alternative["undercut_gain_s"],
            "traffic_loss_s": suggested_alternative["traffic_loss_s"],
            "pit_loss_s": suggested_alternative["pit_loss_s"]
        }
    }

    # 5. Synthesize the 4 Required Sections with exact numbers
    # Section 1: Executive Summary
    finish_str = f"P{finish_pos}" if finish_pos else "an unclassified position"
    grid_str = f"P{grid_pos}" if grid_pos else "the grid"
    delta_str = f"+{pos_delta} places" if pos_delta > 0 else (f"{pos_delta} places" if pos_delta < 0 else "neutral (0 delta)")
    
    exec_summary_lines = [
        f"• Classification Outcome: {driver_name} started {grid_str} and finished {finish_str} ({delta_str}) at the {season} {grand_prix}.",
        f"The model rates strategy at {strat_score:.1f}/100 and pace at {pace_score:.1f}/100.",
        f"In a simulation, pitting on lap {suggested_alternative['simulated_pit_lap']} ({suggested_alternative['target_compound']}) projects a finish of P{suggested_alternative['simulated_finish_position']} ({'+' if suggested_alternative['net_time_delta_s'] >= 0 else ''}{suggested_alternative['net_time_delta_s']}s net delta)."
    ]
    executive_summary = "\n".join(exec_summary_lines)

    # Section 2: What Happened
    stint_descriptions = []
    for s in actual_stints:
        stint_descriptions.append(f"Stint {s['stint']}: Laps {s['start_lap']}–{s['end_lap']} on {s['compound']} ({s['stint_length']} laps)")
    pit_descriptions = []
    for p in actual_pit_stops:
        flag_str = f" [{p['cross_check_flag']}]" if p.get("cross_check_flag") else ""
        pit_descriptions.append(f"Stop {p['pit_stop_number']}: Lap {p['lap']} ({p['compound_in']} ➔ {p['compound_out']}){flag_str}")

    what_happened_text = (
        f"{driver_name} started from {grid_str} and was classified in {finish_str} ({finish_status}), "
        f"scoring {points:.0f} points{distance} for {constructor}. "
        f"The race strategy consisted of {len(actual_stints)} stint(s) with {len(actual_pit_stops)} pit stop(s): "
        f"{'; '.join(stint_descriptions) if stint_descriptions else 'Single stint'}. "
        f"Pit stop timing: {'; '.join(pit_descriptions) if pit_descriptions else 'No stops recorded'}."
    )
    if openf1_cross_check and openf1_cross_check.get("narrative_note"):
        what_happened_text += f" {openf1_cross_check['narrative_note']}"

    # Section 3: Strategy Cost Analysis
    cost_breakdown_items = []
    if strat_score < 70:
        cost_breakdown_items.append(f"Suboptimal pit window execution resulted in a Strategy Score of {strat_score:.1f}/100.")
    else:
        cost_breakdown_items.append(f"Pit window execution remained solid with a Strategy Score of {strat_score:.1f}/100.")
        
    if pace_score < 50:
        cost_breakdown_items.append(f"High lap time variance and fuel-gradient decay yielded a Pace Efficiency Score of {pace_score:.1f}/100.")
    else:
        cost_breakdown_items.append(f"Competitive clean-air pace produced a Pace Efficiency Score of {pace_score:.1f}/100.")
        
    if tire_score < 60:
        cost_breakdown_items.append(f"Excess tyre degradation compared to the grid median reduced the Tyre Management Score to {tire_score:.1f}/100.")
    else:
        cost_breakdown_items.append(f"Strong tyre conservation maintained a Tyre Management Score of {tire_score:.1f}/100.")

    cost_breakdown_items.append(f"Pit Crew Efficiency scored {pit_score:.1f}/100; Race Execution scored {exec_score:.1f}/100.")
    strategy_cost_analysis_text = " ".join(cost_breakdown_items)

    # Section 4: Suggested Alternative Strategy
    time_sign = "+" if suggested_alternative['net_time_delta_s'] >= 0 else ""
    pos_change_sign = "+" if suggested_alternative['projected_position_change'] >= 0 else ""
    suggested_alternative_text = (
        f"FrontWing evaluated {suggested_alternative['candidates_evaluated']} plausible counterfactual scenarios. "
        f"The single best-performing simulated alternative is pitting on Lap {suggested_alternative['simulated_pit_lap']} "
        f"onto {suggested_alternative['target_compound']} tyres (vs actual stop on Lap {suggested_alternative['actual_pit_lap']} on {suggested_alternative['actual_compound']}). "
        f"This yields a projected finish of P{suggested_alternative['simulated_finish_position']} "
        f"({pos_change_sign}{suggested_alternative['projected_position_change']} positions vs actual P{suggested_alternative['actual_finish_position']}) "
        f"with a net race time delta of {time_sign}{suggested_alternative['net_time_delta_s']}s "
        f"(Undercut Gain: {suggested_alternative['undercut_gain_s']}s, Traffic Loss: {suggested_alternative['traffic_loss_s']}s)."
    )

    return {
        "query_type": "strategy_analysis",
        "question": question,
        "driver_id": driver_id,
        "driver_name": driver_name,
        "session_id": session_id,
        "grand_prix": grand_prix,
        "season": season,
        "executive_summary": executive_summary,
        "strategy_report": {
            "what_happened": {
                "grid_position": grid_pos,
                "finish_position": finish_pos,
                "position_delta": pos_delta,
                "status": finish_status,
                "points": points,
                "laps_completed": laps_completed,
                "constructor": constructor,
                "stints": actual_stints,
                "pit_stops": actual_pit_stops,
                "openf1_cross_check": openf1_cross_check,
                "narrative": what_happened_text
            },
            "strategy_cost_analysis": {
                "strategy_score": strat_score,
                "pace_score": pace_score,
                "tire_score": tire_score,
                "pitstop_score": pit_score,
                "execution_score": exec_score,
                "composite_score": composite_score,
                "grid_to_finish_delta": pos_delta,
                "narrative": strategy_cost_analysis_text
            },
            "suggested_alternative": suggested_alternative,
            "suggested_alternative_narrative": suggested_alternative_text,
            "telemetry_comparison": telemetry_comparison
        },
        "evidence": {
            "race_results": driver_result,
            "scoring": scores,
            "stints": actual_stints,
            "pit_stops": actual_pit_stops,
            "openf1_cross_check": openf1_cross_check,
            "best_simulation": suggested_alternative,
            "telemetry_comparison": telemetry_comparison
        }
    }


@traceable(name="strategy_whatif_node", run_type="chain", tags=["strategy-engineer"])
def run_strategy_whatif(
    question: str,
    session_id: str,
    driver_id: str,
    driver_name: str,
    grand_prix: str,
    season: int
) -> Dict[str, Any]:
    """
    Parses user's free-text scenario into SimulationTool parameters and runs real simulation.
    If user specifies unmodeled variables (e.g. late braking, aero), responds honestly.
    """
    logger.info(f"[StrategyPlanner] Running strategy whatif for {driver_name} at {session_id}")

    # Check for unmodeled physical variables
    unmodeled = detect_unmodeled_variable(question)
    if unmodeled:
        logger.info(f"[StrategyPlanner] Detected unmodeled variable: {unmodeled}")
        limitation_message = (
            f"Simulation Limitation: The FrontWing Strategy Engine models pit stop timing (lap numbers) "
            f"and tyre compound choices (Hard, Medium, Soft) with real-world undercut dynamics, "
            f"tyre degradation curves, and traffic bottleneck loss. "
            f"Variables such as '{unmodeled}' are vehicle dynamics or setup parameters that are not modeled "
            f"by the pit strategy simulation engine. Only pit-timing and tyre compound counterfactuals "
            f"can be simulated."
        )
        return {
            "query_type": "strategy_whatif",
            "is_modeled": False,
            "unmodeled_variable": unmodeled,
            "question": question,
            "driver_id": driver_id,
            "driver_name": driver_name,
            "session_id": session_id,
            "grand_prix": grand_prix,
            "season": season,
            "executive_summary": f"• Unmodeled Variable: '{unmodeled}' is not supported by the strategy simulation engine.\n• Supported Scenarios: Pit stop timing (lap numbers) and tyre compound choices.",
            "whatif_simulation": {
                "is_modeled": False,
                "unmodeled_variable": unmodeled,
                "message": limitation_message
            },
            "evidence": {}
        }

    # Fetch actual driver stints/pit stops to interpret relative offsets (e.g. "5 laps earlier")
    strategy_tool = tool_registry.get_tool("strategy_tool")
    strat_payload = strategy_tool.execute({"session_id": session_id, "driver_id": driver_id})
    actual_pit_stops = strat_payload.get("actual_pit_stops", []) if isinstance(strat_payload, dict) else []
    actual_stints = strat_payload.get("actual_stints", []) if isinstance(strat_payload, dict) else []

    actual_pit_lap, actual_compound_out = first_tyre_change(actual_pit_stops, actual_stints)
    if actual_pit_lap is None:
        detail = f"No recorded tyre change for {driver_name} at the {season} {grand_prix} is available for comparison."
        return {"status": "data_unavailable", "query_type": "strategy_whatif", "message": detail,
                "driver_id": driver_id, "driver_name": driver_name, "session_id": session_id,
                "season": season, "grand_prix": grand_prix, "executive_summary": detail}

    # Parse target pit lap using dedicated absolute/ordinal vs relative parser
    target_lap = parse_scenario_pit_lap(question, actual_pit_lap)

    q_lower = question.lower()

    # Parse target compound
    target_compound = actual_compound_out
    if re.search(r"\bsofts?\b", q_lower):
        target_compound = "SOFT"
    elif re.search(r"\bmediums?\b", q_lower):
        target_compound = "MEDIUM"
    elif re.search(r"\bhards?\b", q_lower):
        target_compound = "HARD"
    elif re.search(r"\binters?\b|\bintermediates?\b", q_lower):
        target_compound = "INTERMEDIATE"
    elif re.search(r"\bwets?\b", q_lower):
        target_compound = "WET"

    # Execute real SimulationTool
    simulation_tool = tool_registry.get_tool("simulation_tool")
    sim_res = simulation_tool.execute({
        "session_id": session_id,
        "driver_id": driver_id,
        "simulated_pit_lap": target_lap,
        "target_compound": target_compound
    })

    sim_pos = (sim_res.get("projected_finishing_position") or sim_res.get("simulated_finish_position")) if isinstance(sim_res, dict) else None
    if sim_pos is None:
        return {
            "query_type": "strategy_whatif",
            "is_modeled": True,
            "question": question,
            "driver_id": driver_id,
            "driver_name": driver_name,
            "session_id": session_id,
            "grand_prix": grand_prix,
            "season": season,
            "status": "data_unavailable",
            "message": "Simulation could not be computed for this driver and session.",
            "whatif_simulation": None,
            "evidence": {}
        }

    sim_pos = int(sim_pos)
    act_pos = int(sim_res.get("actual_finishing_position") or sim_res.get("actual_finish_position") or sim_pos)
    pos_change = act_pos - sim_pos
    net_ms = float(sim_res.get("simulated_net_time_gain_ms", 0.0))
    net_s = round(net_ms / 1000.0, 2)
    undercut_gain_s = round(float(sim_res.get("undercut_gain", 0.0)), 2)
    traffic_loss_s = round(float(sim_res.get("traffic_loss", 0.0)), 2)
    pit_loss_s = round(float(sim_res.get("pit_loss", 22.0)), 2)

    pos_str = f"P{sim_pos} ({'+' if pos_change >= 0 else ''}{pos_change})"
    time_str = f"{'+' if net_s >= 0 else ''}{net_s}s net delta"

    exec_summary = (
        f"• Projected Outcome: {driver_name} is simulated to finish {pos_str} at the {season} {grand_prix}.\n"
        f"• Net Race Time Delta: {time_str} by pitting on Lap {target_lap} onto {target_compound}.\n"
        f"• Physics Tradeoff: Undercut gain of {undercut_gain_s}s countered by {traffic_loss_s}s traffic loss and {pit_loss_s}s pit loss."
    )

    analysis_summary = (
        f"Simulation analysis for {driver_name} at the {season} {grand_prix}: "
        f"Changing the pit stop to Lap {target_lap} on {target_compound} tyres (vs actual stop on Lap {actual_pit_lap} on {actual_compound_out}) "
        f"results in a projected finishing position of P{sim_pos} (vs actual P{act_pos}). "
        f"The net race time delta is {time_str}, with an estimated undercut delta of {undercut_gain_s}s and {traffic_loss_s}s lost in traffic."
    )

    scenario_label = f"Pit Lap {target_lap} ({target_compound}) instead of Lap {actual_pit_lap} ({actual_compound_out})"

    sim_laps_formatted = []
    for idx, l in enumerate(sim_res.get("simulated_lap_times") or []):
        if isinstance(l, dict):
            sim_laps_formatted.append(l)
        else:
            lap_num = idx + 1
            comp = actual_compound_out if lap_num < target_lap else target_compound
            sim_laps_formatted.append({
                "lap_number": lap_num,
                "lap_time": round(float(l), 3),
                "compound": comp,
                "is_pit_lap": lap_num == target_lap
            })

    act_pit_laps = [p["lap"] for p in actual_pit_stops] if actual_pit_stops else [actual_pit_lap]
    act_laps_formatted = []
    for idx, l in enumerate(sim_res.get("actual_lap_times") or []):
        if isinstance(l, dict):
            act_laps_formatted.append({
                "lap_number": int(l.get("lap_number", idx + 1)),
                "lap_time": round(float(l.get("lap_time", 0.0)), 3),
                "compound": str(l.get("compound", actual_compound_out)).upper(),
                "is_pit_lap": int(l.get("lap_number", idx + 1)) in act_pit_laps
            })
        else:
            act_laps_formatted.append({
                "lap_number": idx + 1,
                "lap_time": round(float(l), 3),
                "compound": actual_compound_out,
                "is_pit_lap": (idx + 1) in act_pit_laps
            })

    telemetry_comparison = {
        "driver_name": driver_name,
        "driver_id": driver_id,
        "scenario_label": scenario_label,
        "actual": {
            "finish_position": act_pos,
            "total_time_seconds": sim_res.get("actual_total_time_seconds"),
            "pit_laps": act_pit_laps,
            "compounds": [s.get("compound") for s in actual_stints] if actual_stints else [actual_compound_out],
            "stints": actual_stints,
            "lap_times": act_laps_formatted,
            "traffic_loss_s": round(float(sim_res.get("traffic_loss", 0.0)), 2)
        },
        "simulated": {
            "finish_position": sim_pos,
            "position_change": pos_change,
            "total_time_seconds": sim_res.get("projected_total_time_seconds"),
            "pit_laps": [target_lap],
            "compounds": [s.get("compound") for s in sim_res.get("run_parameters", {}).get("stints", [])] or [target_compound],
            "stints": sim_res.get("run_parameters", {}).get("stints", []),
            "lap_times": sim_laps_formatted,
            "net_time_delta_s": net_s,
            "undercut_gain_s": undercut_gain_s,
            "traffic_loss_s": traffic_loss_s,
            "pit_loss_s": pit_loss_s
        }
    }

    return {
        "query_type": "strategy_whatif",
        "is_modeled": True,
        "question": question,
        "driver_id": driver_id,
        "driver_name": driver_name,
        "session_id": session_id,
        "grand_prix": grand_prix,
        "season": season,
        "executive_summary": exec_summary,
        "whatif_simulation": {
            "is_modeled": True,
            "driver_name": driver_name,
            "driver_id": driver_id,
            "scenario_label": scenario_label,
            "original_scenario": {
                "finish_position": act_pos,
                "pit_lap": actual_pit_lap,
                "compound": actual_compound_out,
                "total_time_seconds": sim_res.get("actual_total_time_seconds"),
                "stints": actual_stints
            },
            "simulated_scenario": {
                "finish_position": sim_pos,
                "position_change": pos_change,
                "pit_lap": target_lap,
                "simulated_pit_lap": target_lap,
                "target_compound": target_compound,
                "net_time_delta_s": net_s,
                "undercut_gain_s": undercut_gain_s,
                "traffic_loss_s": traffic_loss_s,
                "pit_loss_s": pit_loss_s,
                "total_time_seconds": sim_res.get("projected_total_time_seconds"),
                "stints": sim_res.get("run_parameters", {}).get("stints", [])
            },
            "telemetry_comparison": telemetry_comparison,
            "analysis_summary": analysis_summary
        },
        "evidence": {
            "simulation": sim_res,
            "actual_pit_stops": actual_pit_stops,
            "telemetry_comparison": telemetry_comparison
        }
    }


@traceable(name="strategy_planner_workflow", run_type="chain", tags=["strategy-engineer"])
def run_strategy_planner(
    question: str,
    session_id: Optional[str] = None,
    driver_id: Optional[str] = None,
    conversation_id: Optional[str] = None,
    history: Optional[list] = None,
    context: Optional[dict] = None
) -> Dict[str, Any]:
    """
    Main entrypoint for POST /strategy/query.
    Classifies query into strategy_analysis vs strategy_whatif and executes dedicated pipeline.
    Supports multi-turn conversation memory via conversation_id.
    """
    start_time = time.time()

    ctx = dict(context or {})

    for turn in reversed(history or []):
        previous = turn.get("context") or {}
        driver_id = driver_id or previous.get("driver_id")
        session_id = session_id or previous.get("session_id")
        for key in ("grand_prix", "season", "driver_name", "driver_id", "session_id"):
            if previous.get(key) is not None:
                ctx.setdefault(key, previous[key])

    # 0. Fast-path check for unmodeled physical variables in what-if scenarios
    query_type = classify_strategy_query(question)
    if query_type == "strategy_whatif":
        unmodeled = detect_unmodeled_variable(question)
        if unmodeled:
            logger.info(f"[StrategyPlanner] Fast-path detected unmodeled variable: {unmodeled}")
            limitation_message = (
                f"Simulation Limitation: The FrontWing Strategy Engine models pit stop timing (lap numbers) "
                f"and tyre compound choices (Hard, Medium, Soft) with real-world undercut dynamics, "
                f"tyre degradation curves, and traffic bottleneck loss. "
                f"Variables such as '{unmodeled}' are vehicle dynamics or setup parameters that are not modeled "
                f"by the pit strategy simulation engine. Only pit-timing and tyre compound counterfactuals "
                f"can be simulated."
            )
            res = {
                "status": "success",
                "query_type": "strategy_whatif",
                "is_modeled": False,
                "unmodeled_variable": unmodeled,
                "question": question,
                "driver_id": driver_id,
                "driver_name": ctx.get("driver_name"),
                "session_id": session_id,
                "grand_prix": ctx.get("grand_prix"),
                "season": ctx.get("season"),
                "executive_summary": f"- Unmodeled Variable: '{unmodeled}' is not supported by the strategy simulation engine.\n- Supported Scenarios: Pit stop timing (lap numbers) and tyre compound choices.",
                "whatif_simulation": {
                    "is_modeled": False,
                    "unmodeled_variable": unmodeled,
                    "message": limitation_message
                },
                "evidence": {},
                "conversation_id": conversation_id,
                "latency_ms": int((time.time() - start_time) * 1000)
            }
            return res

    hints = {**ctx}
    if session_id:
        hints["session_id"] = session_id
    if driver_id:
        hints["driver_id"] = driver_id
    contract = parse_semantic_query(question, history=history, context=hints)
    entities = contract["entities"]
    res_session_id, grand_prix, season = (entities.get(k) for k in ("session_id", "grand_prix", "season"))
    drv_name = contract.get("requested_driver")
    resolved_drv_id = (entities.get("driver_ids_by_name") or {}).get(drv_name)
    message = contract.get("clarification")
    if not message and not res_session_id:
        message = "Which Grand Prix should I analyze? I need a session with published results."
    if not message and len(contract.get("comparison_drivers") or []) > 1:
        names = " or ".join(contract["comparison_drivers"])
        message = f"Whose pit strategy should I analyze at the {season} {grand_prix}: {names}?"
    if not message and not resolved_drv_id:
        message = (f"{drv_name} does not appear in the {season} {grand_prix} entry list." if drv_name else
                   f"Which driver from the {season} {grand_prix} should I analyze?")
    if message:
        return {"status": "needs_clarification", "needs_clarification": True, "query_type": "unknown",
                "conversation_id": conversation_id, "message": message, "executive_summary": message,
                "session_id": res_session_id, "grand_prix": grand_prix, "season": season}

    # 3. Classify Intent: strategy_whatif vs strategy_analysis
    query_type = classify_strategy_query(question)
    logger.info(f"[StrategyPlanner] Classified query type: '{query_type}' for {drv_name} at {res_session_id}")

    # A timing question needs recorded stints, even on a weekend without
    # enough clean laps for scoring or a counterfactual simulation.
    if (query_type == "strategy_analysis" and contract.get("intent") == "pit_stop_timing"
            and not re.search(r"\b(?:analy[sz]e|analysis|evaluate|review|explain)\b", question, re.I)):
        from app.services.pit_record import describe_stops
        recorded = tool_registry.get_tool("strategy_tool").execute({
            "session_id": res_session_id, "driver_id": resolved_drv_id
        }) or {}
        summary = describe_stops(drv_name, season, grand_prix, recorded)
        if entities.get("saved_fallback"):
            summary += " This is the latest saved classification. The live results calendar was unavailable."
        return {"status": "success" if recorded.get("actual_stints") else "data_unavailable",
                "query_type": "pit_stop_timing", "driver_id": resolved_drv_id, "driver_name": drv_name,
                "session_id": res_session_id, "grand_prix": grand_prix, "season": season,
                "final_answer": summary, "executive_summary": summary, "question": question,
                "evidence": {"stints": recorded.get("actual_stints", []),
                             "pit_stops": recorded.get("actual_pit_stops", []),
                             "openf1_cross_check": recorded.get("openf1_cross_check")},
                "conversation_id": conversation_id, "latency_ms": int((time.time() - start_time) * 1000)}

    # 4. Dispatch to dedicated handler
    if query_type == "strategy_whatif":
        res = run_strategy_whatif(
            question=question,
            session_id=res_session_id,
            driver_id=resolved_drv_id,
            driver_name=drv_name,
            grand_prix=grand_prix,
            season=season
        )
    else:
        res = run_strategy_analysis(
            question=question,
            session_id=res_session_id,
            driver_id=resolved_drv_id,
            driver_name=drv_name,
            grand_prix=grand_prix,
            season=season
        )

    res["latency_ms"] = int((time.time() - start_time) * 1000)
    res.setdefault("status", "success")
    res["conversation_id"] = conversation_id

    return res
