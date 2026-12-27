"""Bind a natural-language request to one event and its participating drivers."""
import re
from collections import defaultdict

from app.core.db import execute_query
from app.core.logger import logger
from app.core.session_resolver import SessionResolver, get_current_f1_season
from app.services.published_results import match_event, normalized_name, published_events


ORDINALS = ("first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth",
            "tenth", "eleventh", "twelfth", "thirteenth", "fourteenth", "fifteenth", "sixteenth",
            "seventeenth", "eighteenth", "nineteenth", "twentieth", "twenty first", "twenty second")


def requested_place(question):
    q = normalized_name(question)
    pos = re.search(r"\bp(\d+)\b", q)
    if pos:
        return int(pos[1])
    if not re.search(r"\b(?:finish(?:ed|er)?|who|place|which driver|ended|came|was|position|ranked)\b", q):
        return None
    ordinal = re.search(r"\b(\d+)(?:st|nd|rd|th)\b", q)
    if ordinal:
        return int(ordinal[1])
    match = re.search(r"\b(" + "|".join(reversed(ORDINALS)) + r")\b", q)
    return ORDINALS.index(match[1]) + 1 if match else None


def session_metadata(session_id):
    if not session_id:
        return None
    rows = execute_query(
        """SELECT s.id AS session_id, r.year AS season, r.name AS grand_prix, s.type AS session_type
           FROM sessions s JOIN races r ON r.id=s.race_id WHERE s.id=%s""",
        (session_id,), fetch=True)
    return dict(rows[0]) if rows else None


def latest_weekend_session(year, session_type):
    """A completed Sunday race is not proof that the weekend had a sprint."""
    import fastf1
    import pandas as pd

    now = pd.Timestamp.now(tz="UTC")
    labels = {session_type}
    if session_type.startswith("FP"):
        labels.add("Practice " + session_type[-1])
    if session_type == "Sprint Qualifying":
        labels.add("Sprint Shootout")
    schedule = fastf1.get_event_schedule(year, include_testing=False)
    slots = []
    for _, row in schedule.iterrows():
        for i in range(1, 6):
            if row.get(f"Session{i}") not in labels:
                continue
            start = pd.to_datetime(row.get(f"Session{i}DateUtc"), utc=True, errors="coerce")
            if pd.notna(start) and start <= now:
                slots.append((start, row["EventName"]))
    return max(slots)[1] if slots else None


def latest_saved_race(season, current):
    """When the public calendar is offline, only use a recorded classification."""
    rows = execute_query(
        """SELECT s.id AS session_id, r.year AS season, r.name AS grand_prix, s.type AS session_type
           FROM races r JOIN sessions s ON s.race_id=r.id
           WHERE r.year BETWEEN %s AND %s AND r.date <= CURRENT_DATE AND lower(s.type)='race'
             AND EXISTS(SELECT 1 FROM race_results rr WHERE rr.session_id=s.id AND rr.position=1)
           ORDER BY r.year DESC, r.round DESC LIMIT 1""",
        (season or current - 1, season or current), fetch=True)
    return dict(rows[0], status="success") if rows else {}


def resolve_event(question, gp, season, context):
    current = get_current_f1_season()
    latest = re.search(
        r"\b(?:latest|most recent|last|previous) (?:(?:completed|published|classified|f1|formula (?:1|one)) )*"
        r"(?:race|grand prix|gp|results?|classification|podium|sprint|quali(?:fying)?|fp[123]|practice [123])\b",
        question, re.I)
    session_type = "Race"
    for pattern, label in ((r"\b(sprint qualifying|sprint shootout|sq)\b", "Sprint Qualifying"),
                           (r"\b(qualifying|quali|qualy)\b", "Qualifying"),
                           (r"\bsprint\b", "Sprint"),
                           (r"\b(?:fp|practice )([123])\b", "practice")):
        mentioned = re.search(pattern, question, re.I)
        if mentioned:
            session_type = f"FP{mentioned[1]}" if label == "practice" else label
            break
    asks_for_result = re.search(
        r"\b(vs|versus|compare|finish(?:ed|ing)?|won|winner|podium|pit(?:ted|ting)?|points?|fastest lap|best lap|"
        r"tyres?|tires?|pitstops?|stops?|positions?|place(?:d)?|perform(?:ance|ed)?|how did|rating|score(?:d|card)?|strategy|box(?:ed)?|"
        r"lap times?|telemetry|race pace|pit strategy|stints?|qualifying|sprint|throttle|braking|speeds?|"
        r"top (?:\d+|three|five|ten)|classification|results?|sectors?|lap \d+|race)\b", question, re.I
    ) or requested_place(question) is not None
    names_place = re.search(
        r"\b(?:at|in)\s+(?!(?:19\d{2}|20\d{2}|(?:the )?(?:latest|most recent|last|previous|race|"
        r"first|second|third|p\d+|lap|position|what lap|which lap))\b)[^?]+", question, re.I)
    implicit_latest = (asks_for_result or session_type != "Race") and not names_place and not (context.get("session_id") or context.get("grand_prix"))
    if gp or latest or asks_for_result or names_place or session_type != "Race":
        # A venue newly added to the calendar need not be in the nickname dictionary.
        try:
            calendar = published_events(season or current)
            event = match_event(question, calendar)
            if event:
                gp = event["raceName"]
            elif not gp and (latest or implicit_latest):
                if session_type != "Race":
                    for year in ([season] if season else [current, current - 1]):
                        gp = latest_weekend_session(year, session_type)
                        if gp:
                            season = year
                            break
                elif not calendar and not season:
                    calendar = published_events(current - 1)
                if session_type == "Race" and calendar:
                    event = max(calendar, key=lambda row: int(row["round"]))
                    gp, season = event["raceName"], int(event["season"])
        except (OSError, ValueError, KeyError, RuntimeError) as exc:
            logger.warning(f"Calendar lookup unavailable: {exc}")
            if session_type == "Race" and not gp and (latest or implicit_latest):
                saved = latest_saved_race(season, current)
                if saved:
                    return {**saved, "saved_fallback": True}
    if not gp and not latest:
        gp = context.get("grand_prix") or (session_metadata(context.get("session_id")) or {}).get("grand_prix")
        # Conversation history supplies a venue, never a season. Only the question can pin an edition.
    if not gp:
        return {"session_type": session_type, "unresolved_latest": bool(latest)}
    event = SessionResolver.resolve_session(grand_prix=gp, season=season, session_type=session_type)
    return {"session_type": session_type, **event}


def session_roster(session_id):
    return execute_query(
        """SELECT d.id, d.first_name, d.last_name, d.code, c.name AS team FROM race_results rr
           JOIN drivers d ON d.id=rr.driver_id JOIN constructors c ON c.id=rr.constructor_id
           WHERE rr.session_id=%s ORDER BY rr.position""",
        (session_id,), fetch=True)


def timing_driver_ids(session_id, identifier):
    """Older lap archives used a second ID for some entrants. Match by code and surname in this session."""
    key = normalized_name(identifier)
    grid = session_roster(session_id)
    matches = [r for r in grid if key in {normalized_name(r["id"]), normalized_name(r["code"]),
                                          normalized_name(r["last_name"]),
                                          normalized_name(f"{r['first_name']} {r['last_name']}")}]
    if len(matches) != 1:
        return [identifier]
    entrant = matches[0]
    rows = execute_query(
        """SELECT d.id, d.last_name FROM drivers d WHERE d.code=%s
           AND EXISTS(SELECT 1 FROM laps l WHERE l.driver_id=d.id AND l.session_id=%s)""",
        (entrant["code"], session_id), fetch=True)
    return list(dict.fromkeys([entrant["id"], *(r["id"] for r in rows if
                               normalized_name(r["last_name"]) == normalized_name(entrant["last_name"]))]))


def match_drivers(question, entrants, aliases):
    """Use longest explicit names first. Shared names are resolved within the event."""
    roster = defaultdict(set)
    history = defaultdict(set)
    people = {}
    for row in entrants:
        full = " ".join(filter(None, (row["first_name"], row["last_name"])))
        people[full] = row
        keys = {full, row["last_name"], row["code"], *row["first_name"].split()}
        for first in row["first_name"].split():
            keys.add(f"{first} {row['last_name']}")
        for key in filter(None, keys):
            roster[normalized_name(key)].add(full)

    for alias, name in aliases.items():
        # Map nicknames onto the actual entrant's spelling and database identity.
        on_grid = roster.get(normalized_name(name))
        targets = on_grid or {name}
        for key in {normalized_name(alias), normalized_name(name), normalized_name(name).split()[0]}:
            history[key].update(targets)
    query = normalized_name(question)
    mentions = []
    for key in roster.keys() | history.keys():
        if not key:
            continue
        for match in re.finditer(r"\b" + re.escape(key) + r"\b", query):
            # Some timing codes are also ordinary English words.
            if key in {"had", "per", "nor", "gas"} and not (
                re.search(r"\b" + key.upper() + r"\b", question)
                or re.search(r"\b(?:vs|versus|compare|against)\s+" + key + r"\b|\b" + key + r"\s+(?:vs|versus|against)\b", query)
            ):
                continue
            mentions.append((match.start(), match.end(), key))
    spans = []
    for start, end, key in sorted(mentions, key=lambda m: (m[0] - m[1], m[0])):
        if all(end <= a or start >= b for a, b, _ in spans):
            spans.append((start, end, key))
    names = []
    for _, _, key in sorted(spans):
        candidates = roster.get(key) or history[key]
        if len(candidates) > 1:
            return [], {}, f"Which driver do you mean by '{key}': " + " or ".join(sorted(candidates)) + "?"
        name = next(iter(candidates))
        if name not in names:
            names.append(name)
    return names, {name: people[name]["id"] for name in names if name in people}, None
