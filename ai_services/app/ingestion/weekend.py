"""Resolve a calendar event without reassigning historical sessions to another GP."""

import re

import pandas as pd

from app.core.db import execute_query as query, write_rows
from app.services.published_results import normalized_name


def event_key(name):
    # Legacy Windows COPY files contain a small number of UTF-8 venue names
    # previously decoded with the console code page. Repair only reversible bytes.
    if any(c in name for c in ("├", "┬", "╬")):
        try:
            name = name.encode("cp850").decode("utf8")
        except UnicodeError:
            pass
    return re.sub(r" (grand prix|gp)$", "", normalized_name(name))


def plan_rounds(rows, year, name, number, calendar):
    """Follow only the chain of provisional round numbers blocking this event."""
    key = event_key(name)
    slug = re.sub(r" (grand prix|gp)$", "", name.lower()).replace(" ", "_")
    identifier = f"{year}_{slug}_gp"
    official = {}
    for title, position in calendar:
        label = event_key(title)
        if label in official and official[label] != position:
            raise ValueError("Ambiguous calendar event")
        official[label] = position
    if official and official.get(key) != number:
        raise ValueError("Race does not match the requested official round")
    matches = [row for row in rows if event_key(row["name"]) == key]
    if len(matches) > 1:
        raise ValueError("Multiple stored weekends match the same event")
    if matches:
        identifier = matches[0]["id"]
    elif any(row["id"] == identifier for row in rows):
        raise ValueError("Race identifier belongs to another weekend")

    occupied = {r["round"]: r for r in rows}
    moves = {}
    target = number
    if matches and matches[0]["round"] != target and not official:
        raise ValueError("An official schedule is required before renumbering a race")
    if matches and matches[0]["round"] != target:
        moves[identifier] = target
    while target in occupied:
        occupant = occupied[target]
        other = occupant["id"]
        if other == identifier:
            break
        if other in moves:
            raise ValueError("Conflicting round assignments")
        destination = official.get(event_key(occupant["name"]))
        if destination is None and not occupant["has_sessions"]:
            # Keep an unused provisional shell, including any external references.
            destination = max(99, *occupied) + 1
        if destination is None or destination == target or destination in moves.values():
            raise ValueError("Cannot move a recorded race without a verified calendar match")
        moves[other] = destination
        target = destination
    return identifier, moves


def resolve_weekend(session, calendar=()):
    """Run inside the caller's transaction. A renumbering and its publication are atomic."""
    year = int(session.date.year)
    number = int(session.event["RoundNumber"])
    name = str(session.event["EventName"])
    if number < 1 or not event_key(name):
        raise ValueError("A named championship event is required")
    query("SELECT pg_advisory_xact_lock(hashtext(%s))", (f"weekend:{year}",))
    rows = query(
        """SELECT r.id,r.round,r.name,EXISTS (SELECT FROM sessions WHERE race_id=r.id) AS has_sessions
           FROM races r WHERE r.year=%s FOR UPDATE""", (year,), fetch=True)
    identifier, moves = plan_rounds(rows, year, name, number, calendar)
    if moves:
        # Two passes allow swaps without violating either unique season/round index.
        first = min(0, *(r["round"] for r in rows)) - len(moves)
        for positions in (list(range(first, first + len(moves))), list(moves.values())):
            params = (list(moves), positions, year)
            query("""UPDATE published_race_sync p SET round=m.n
                     FROM unnest(%s::text[], %s::int[]) m(id,n) JOIN sessions s ON s.race_id=m.id
                     WHERE s.id=p.session_id AND p.season=%s""", params)
            query("""UPDATE races r SET round=m.n FROM unnest(%s::text[], %s::int[]) m(id,n)
                     WHERE r.id=m.id AND r.year=%s""", params)
    return identifier


def store_session(session, race_id):
    event = session.event
    name = str(event["EventName"])
    location = str(event["Location"])
    circuit = location.lower().replace(" ", "_")
    event_date = event.get("Session5DateUtc")
    if pd.isna(event_date):
        event_date = session.date
    kind = {"R": "Race", "Q": "Qualifying", "SQ": "Sprint Qualifying", "S": "Sprint"}.get(session.name, session.name)
    sites = query("""SELECT id FROM circuits WHERE id=%s OR lower(location)=lower(%s)
                     ORDER BY (id=%s) DESC,id LIMIT 1""", (circuit, location, circuit), fetch=True)
    if sites:
        circuit = sites[0]["id"]
    else:
        query("""INSERT INTO circuits(id,name,location,country) VALUES (%s,%s,%s,%s)
                 ON CONFLICT(id) DO NOTHING""", (circuit, name, location, str(event.get("Country") or "Unknown")))
    query("""INSERT INTO races (id,year,round,name,circuit_id,date) VALUES (%s,%s,%s,%s,%s,%s)
             ON CONFLICT(id) DO UPDATE SET name=excluded.name,date=excluded.date""",
          (race_id, session.date.year, int(event["RoundNumber"]), name, circuit, event_date.date()))
    prior = query("SELECT id FROM sessions WHERE race_id=%s AND lower(type)=lower(%s)",
                  (race_id, kind), fetch=True)
    if len(prior) > 1:
        raise ValueError("Multiple sessions for one event and session type")
    sid = prior[0]["id"] if prior else f"{race_id}_{kind.lower().replace(' ', '_')}"
    stored = query("""INSERT INTO sessions(id,race_id,type,date,status) VALUES (%s,%s,%s,%s,'completed')
                      ON CONFLICT (id) DO UPDATE SET status='completed',date=excluded.date
                      WHERE sessions.race_id=excluded.race_id AND lower(sessions.type)=lower(excluded.type)
                      RETURNING id""", (sid, race_id, kind, session.date.date()), fetch=True)
    if not stored:
        raise ValueError("Session identifier belongs to a different race")
    return sid


def text(row, key, fallback=""):
    value = row.get(key)
    return fallback if pd.isna(value) or not str(value).strip() else str(value).strip()


def integer(row, key):
    return None if pd.isna(row.get(key)) else int(row[key])


def reconcile_aliases(sid, entries, assigned):
    """Retire only duplicate result keys confirmed by a complete classified roster.

    Keep the key used by timing and replay assets. Preserve the original results
    in a separate, negative revision before updating the surviving classification.
    """
    duplicates, no_crossings = [], []
    for code, (identity, result) in entries.items():
        matches = [d for d in assigned if d["code"] == code and d["classified"]]
        if len(matches) <= 1:
            continue
        timed = [d for d in matches if d["timed"]]
        chosen = timed or [d for d in matches if d["id"] == identity]
        if len(chosen) != 1:
            raise ValueError("Conflicting timed identities for an existing entrant")
        if timed and result is not None and integer(result, "LapsCompleted") == 0:
            no_crossings.append(chosen[0]["id"])
        duplicates.extend(d for d in matches if d != chosen[0])
    if not duplicates:
        return
    stored = {d["code"] for d in assigned if d["classified"]}
    if stored != set(entries):
        raise ValueError("Conflicting stored roster")
    query("""WITH original AS (
               SELECT jsonb_agg(to_jsonb(rr) || jsonb_build_object('unclassified_timing',
                 CASE WHEN rr.driver_id=ANY(%s) THEN
                    (SELECT jsonb_agg(to_jsonb(l)) FROM laps l
                     WHERE l.session_id=rr.session_id AND l.driver_id=rr.driver_id)
                 END) ORDER BY rr.driver_id) AS value
               FROM race_results rr WHERE rr.session_id=%s
             )
             INSERT INTO classification_revisions(session_id,revision,checksum,source,classification)
             SELECT id,-1-data_revision,md5(value::text),'Prior to driver alias reconciliation',value
             FROM sessions,original WHERE id=%s""", (no_crossings, sid, sid))
    if no_crossings:
        query("""UPDATE laps SET is_valid=false,lap_time_ms=NULL,sector_1_ms=NULL,sector_2_ms=NULL,sector_3_ms=NULL
                 WHERE session_id=%s AND driver_id=ANY(%s)""", (sid, no_crossings))
    query("DELETE FROM race_results WHERE session_id=%s AND driver_id=ANY(%s)",
          (sid, [entry["id"] for entry in duplicates]))
    for item in duplicates:
        item["classified"] = False


def store_results(session, sid):
    """Keep each entrant's existing session ID when older imports use a driver alias."""
    entries = {}
    for _, row in session.results.iterrows():
        code = text(row, "Abbreviation", text(row, "AbbreviatedName")).upper()
        identity = text(row, "DriverId", text(row, "LastName", code)).lower()
        if not re.fullmatch(r"[A-Z0-9]{2,3}", code) or code in entries:
            raise ValueError("Missing or ambiguous driver code")
        entries[code] = (identity, row)
    assigned = query(
        """SELECT d.code,d.id,rr.driver_id IS NOT NULL AS classified,
                  EXISTS(SELECT FROM laps l WHERE l.session_id=%s AND l.driver_id=d.id) AS timed
           FROM drivers d LEFT JOIN race_results rr ON rr.driver_id=d.id AND rr.session_id=%s
           WHERE d.code=ANY(%s) OR d.id=ANY(%s)""",
        (sid, sid, list(entries), [v[0] for v in entries.values()]), fetch=True)
    identities = {d["id"]: d["code"] for d in assigned}
    if (session.name == "Race" and len(entries) >= 15 and session.results.Position.notna().all()
            and session.results.Position.is_unique):
        reconcile_aliases(sid, entries, assigned)
    teams, roster, results, drivers, aliases_to_align = {}, {}, [], [], []
    for code, (identity, row) in entries.items():
        aliases = [d for d in assigned if d["code"] == code and (d["timed"] or d["classified"])]
        if aliases:
            selected = [d for d in aliases if d["classified"]] or aliases
            if len(selected) > 1 and not any(d["id"] == identity for d in selected):
                raise ValueError("Conflicting identities for an existing entrant")
            if len(selected) == 1:
                identity = selected[0]["id"]
                timed = [d["id"] for d in aliases if d["timed"]]
                if len(timed) == 1 and identity != timed[0] and selected[0]["classified"]:
                    # Some imports put the result and timing on different DB IDs
                    # for the same entrant. Retain both player records and all
                    # samples. Align this one result with the existing lap key.
                    aliases_to_align.append((identity, timed[0]))
                    identity = timed[0]
        if identities.get(identity) not in (None, code) or identity in roster.values():
            raise ValueError("Driver identifier belongs to another entrant")
        roster[code] = identity
        team = text(row, "TeamName")
        constructor = team.lower().replace(" ", "_") if team else None
        if constructor:
            teams[constructor] = team
        drivers.append((identity, constructor, text(row, "FirstName", "Driver"), text(row, "LastName", code),
                        code, integer(row, "DriverNumber"), text(row, "CountryCode"), session.date.date()))
        points = float(row.Points) if pd.notna(row.get("Points")) else None
        results.append((sid, identity, constructor, integer(row, "GridPosition"), integer(row, "Position"),
                        points, text(row, "Status") or None, integer(row, "LapsCompleted")))
    write_rows("INSERT INTO constructors(id,name) VALUES %s ON CONFLICT DO NOTHING", sorted(teams.items()))
    for old, new in aliases_to_align:
        query("UPDATE race_results SET driver_id=%s WHERE session_id=%s AND driver_id=%s", (new, sid, old))
    write_rows("""INSERT INTO drivers(id,constructor_id,first_name,last_name,code,driver_number,nationality,profile_date)
                  VALUES %s ON CONFLICT (id) DO UPDATE SET
                  constructor_id=coalesce(excluded.constructor_id,drivers.constructor_id),first_name=excluded.first_name,
                  last_name=excluded.last_name,code=excluded.code,driver_number=excluded.driver_number,
                  profile_date=excluded.profile_date
                  WHERE drivers.profile_date IS NULL OR drivers.profile_date<=excluded.profile_date""", sorted(drivers))
    write_rows("""INSERT INTO race_results(session_id,driver_id,constructor_id,grid_position,position,points,status,laps_completed)
                  VALUES %s ON CONFLICT(session_id,driver_id) DO UPDATE SET
                  constructor_id=coalesce(excluded.constructor_id,race_results.constructor_id),
                  grid_position=coalesce(excluded.grid_position,race_results.grid_position),
                  position=coalesce(excluded.position,race_results.position),
                  points=coalesce(excluded.points,race_results.points),
                  laps_completed=coalesce(excluded.laps_completed,race_results.laps_completed),
                  status=coalesce(excluded.status,race_results.status)""", results)
    return roster
