"""Published driver and constructor tables, distinct from a single GP result."""
import json
import math
import re
import time
from functools import lru_cache
from urllib.request import Request, urlopen

from app.core.logger import logger
from app.core.session_resolver import get_current_f1_season
from app.services.published_results import match_event, normalized_name, published_events
from app.services.query_context import match_drivers, requested_place


def championship_request(question):
    q = normalized_name(question)
    if re.search(r"\b(?:how (?:are|do|does)|explain|rules|system|what if|predict|race standings|race classification)\b", q):
        return False
    if re.search(r"\b(?:standings|championships?|champions?|wdc|wcc|title|points table|points leader)\b", q):
        return True
    if not re.search(r"\b(?:points?|wins?|victories|leads?|leading)\b", q):
        return False
    # A year can scope a single race, e.g. "points at Monza in 2025".
    # Keep that on the race classification path unless a table was requested.
    if not re.search(r"\b(?:before|after|following|through)\b", q) and re.search(
        r"\b(?:at|during|gp|grand prix|race|sprint|round)\b"
        r"|\bin (?!((the|this|last|previous|current) )?(?:19\d\d|20\d\d|season|year|total)\b)", q
    ):
        return False
    return bool(re.search(r"\b(?:season|year|overall|total|so far|to date)\b", q)
                or re.search(r"\b(?:points|wins) (?:does|do) .+ have\b", q)
                or (re.search(r"\b(?:points|wins|victories)\b", q)
                    and re.search(r"\b(?:19[5-9]\d|20\d{2})\b", q)))


@lru_cache(maxsize=128)
def _table(season, number, teams, refresh):
    name = "Constructor" if teams else "Driver"
    url = f"https://api.jolpi.ca/ergast/f1/{season}/{number}/{name.lower()}standings.json?limit=100"
    with urlopen(Request(url, headers={"User-Agent":"FrontWing standings"}), timeout=8) as response:
        rows = json.load(response)["MRData"]["StandingsTable"]["StandingsLists"]
    if len(rows) != 1 or int(rows[0]["season"]) != season or int(rows[0]["round"]) != number:
        raise ValueError("Wrong standings edition")
    entries = []
    for row in rows[0][name+"Standings"]:
        subject = row[name]
        person = {"id": subject["constructorId"], "name": subject["name"]} if teams else {
            "id": subject["driverId"], "code": subject.get("code"),
            "first_name": subject["givenName"], "last_name": subject["familyName"],
            "name": f"{subject['givenName']} {subject['familyName']}"}
        points = float(row["points"])
        if not math.isfinite(points):
            raise ValueError("Invalid points")
        entries.append({**person, "points": points, "position": int(row["position"]), "wins": int(row["wins"])})
    entries.sort(key=lambda row: row["position"])
    if not entries or entries[0]["position"] != 1:
        raise ValueError("Missing leader")
    return url, entries


@lru_cache(maxsize=32)
def _final_round(season, refresh):
    url = f"https://api.jolpi.ca/ergast/f1/{season}.json?limit=100"
    with urlopen(Request(url, headers={"User-Agent":"FrontWing calendar"}), timeout=8) as response:
        races = json.load(response)["MRData"]["RaceTable"]["Races"]
    return max(int(r["round"]) for r in races if int(r["season"]) == season)


def _report(question, message, season, evidence=None, clarify=False):
    sources = [{"title": f"Jolpica F1 · {season} round {evidence['round']} standings",
                "url": evidence["source_url"]}] if evidence else []
    tools = ["standings"] if evidence else []
    return {"question": question, "query_type": "standings", "season": season,
            "status": "success" if evidence else "needs_clarification" if clarify else "DATA_UNAVAILABLE",
            "needs_clarification": clarify, "errors": [] if evidence or clarify else ["Standings unavailable"],
            "confidence": 95 if evidence else 0, "sources": sources, "tools_used": tools,
            "final_answer": message, "evidence": {"standings": evidence} if evidence else {},
            "investigation_report": {"Executive Summary": message, "Evidence": tools, "Sources": sources}}


def answer_championship(question):
    from app.agents.nlp_parser import F1_DRIVER_ALIAS_MAP, F1_TEAM_ALIAS_MAP

    q = normalized_name(question)
    years = set(re.findall(r"\b(?:19[5-9]\d|20\d{2})\b", q))
    if len(years) > 1:
        return _report(question, "Which single season should I use for the standings?", None, clarify=True)
    current = get_current_f1_season()
    previous = bool(re.search(r"\b(last|previous) (year|season)\b", q))
    season = int(next(iter(years))) if years else current - previous
    aliases = {normalized_name(team) for alias, team in F1_TEAM_ALIAS_MAP.items() if f" {alias} " in f" {q} "}
    teams = bool(re.search(r"\b(?:constructors?|teams?|wcc)\b", q) or aliases)
    if teams and re.search(r"\b(?:drivers?|wdc)\b", q):
        return _report(question, "Would you like the drivers’ table or the constructors’ table?", season, clarify=True)
    kind = "Constructors" if teams else "Drivers"
    try:
        races = published_events(season)
        if not races and not (years or previous or re.search(r"\b(this|current) (year|season)\b", q)):
            season -= 1
            races = published_events(season)
        if not races:
            return _report(question, f"No published standings were found for {season}.", season)
        last = max(int(r["round"]) for r in races)
        named = match_event(question, races)
        requested = re.search(r"\bround\s*(\d+)\b", q)
        if re.search(r"\b(?:before|after|following|through)\b", q) and not (named or requested):
            return _report(question, "Which published Grand Prix or round should I use?", season, clarify=True)
        number = int(requested[1]) if requested else int(named["round"]) if named else last
        if re.search(r"\bbefore\b", q):
            number -= 1
        if not any(int(r["round"]) == number for r in races):
            return _report(question, f"Round {number} has no published {season} classification.", season)
        url, entries = _table(season, number, teams, int(time.time() // 300))
    except (OSError, ValueError, TypeError, KeyError, IndexError) as exc:
        logger.error("Standings read failed for %s: %s", season, exc, exc_info=True)
        return _report(question, f"I couldn't verify the {season} {kind.lower()}’ standings.", season)

    if teams:
        selected = [r for r in entries if any(f" {key} " in f" {q} " or key in aliases
                    or normalized_name(F1_TEAM_ALIAS_MAP.get(key)) in aliases
                    for key in (normalized_name(r["id"]), normalized_name(r["name"])))]
        if aliases and not selected:
            return _report(question, f"That team does not appear in the {season} table for round {number}.", season)
    else:
        names, ids, clarification = match_drivers(question, entries, F1_DRIVER_ALIAS_MAP)
        if clarification:
            return _report(question, clarification, season, clarify=True)
        if len(names) != len(ids):
            return _report(question, f"I couldn't match every requested driver in the {season} standings.", season)
        selected = [r for r in entries if r["id"] in ids.values()]

    position = requested_place(q)
    if position is not None:
        selected = [r for r in entries if r["position"] == position]
        if not selected:
            return _report(question, f"P{position} is absent from this published table.", season)
    if not selected:
        if re.search(r"\b(?:vs|versus|compare|how many (?:points|wins))\b", q):
            return _report(question, f"Which {kind.lower()} should I look up?", season, clarify=True)
        limit = re.search(r"\btop (\d+)\b", q)
        count = int(limit[1]) if limit else len(entries) if "full" in q else 5
        selected = entries[:max(1,count)]

    heading = f"{season} {kind}’ Championship after round {number}"
    won = season < current and number == last
    if season == current and number == last and re.search(r"\b(?:won|winner|champion|title)\b", q):
        try:
            won = number == _final_round(season, int(time.time() // 300))
        except (OSError, ValueError, KeyError, TypeError):
            pass  # A verified interim table is still informative.
    if won and not (position or aliases) and selected[0]["position"] == 1:
        heading = f"{entries[0]['name']} won the {season} {kind}’ Championship"
    details = [f"P{r['position']} {r['name']} · {r['points']:g} points · {r['wins']} "
               f"{'win' if r['wins'] == 1 else 'wins'}" for r in selected]
    if len(selected) == 2:
        gap = selected[0]["points"] - selected[1]["points"]
        details.append(f"Points gap · {gap:g}")
    evidence = {"season": season, "round": number, "category": kind, "source_url": url, "rows": selected}
    return _report(question, ".\n".join([heading, *details])+".", season, evidence)
