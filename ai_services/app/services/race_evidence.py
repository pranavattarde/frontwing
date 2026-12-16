"""Persist the timing index, independent channel checks and revision history."""

import hashlib
import json
from threading import Lock

from psycopg2.extras import Json
from requests import RequestException, Timeout, ConnectionError, HTTPError

from app.core.db import execute_query as query, transaction, write_rows
from app.services.lap_archive import open_timing, fast_timing, load_trace
from app.services.race_moments import PitHistory, find_moments
from app.services.replay_archive import ArchiveBusy, ReplayUnavailable


def event(session):
    found = query(
        """SELECT r.year,r.round,s.date FROM sessions s JOIN races r ON r.id=s.race_id
                     WHERE s.id=%s AND lower(s.type)='race'""",
        (session,),
        fetch=True,
    )
    if not found:
        raise LookupError("Race is missing from the timing archive.")
    return found[0]


_build_locks = [Lock() for _ in range(16)]


def stored_crossings(session):
    return query(
        """SELECT d.code AS driver, l.lap_number AS lap, l.lap_time_ms/1000.0::float AS duration,
               nullif(l.compound,'UNKNOWN') AS compound, p.source AS timing_source
           FROM published_race_sync p JOIN race_results r ON r.session_id=p.session_id
           JOIN drivers d ON d.id=r.driver_id
           JOIN laps l ON (l.session_id,l.driver_id)=(r.session_id,r.driver_id)
           WHERE p.session_id=%s AND l.lap_time_ms>0 AND l.lap_number>0
             AND (r.laps_completed IS NULL OR l.lap_number<=r.laps_completed)
           ORDER BY d.code,l.lap_number""",
        (session,), fetch=True)


def include_elapsed_times(rows, recorded):
    """A missing provider clock must not hide an independently recorded lap time."""
    indexed = {(r["driver"], r["lap"]): r for r in rows}
    for lap in recorded:
        key = lap["driver"], lap["lap"]
        if key in indexed:
            if not indexed[key].get("duration"):
                indexed[key].update(duration=lap["duration"], timing_source=lap["timing_source"])
        else:
            row = dict(lap, start=None, end=None, pos=None, age=None, number=None, out=False)
            row["in"] = False
            rows.append(row)
            indexed[key] = row
    return rows


def publish(session, refresh=False):
    with _build_locks[hash(session) % len(_build_locks)]:
        if not refresh and query(
            "SELECT 1 FROM race_evidence WHERE session_id=%s", (session,), fetch=True
        ):
            return
        race = event(session)
        rows = []
        source = "OpenF1"
        if race["year"] >= 2023:
            try:
                rows = open_timing(race)
            except (ReplayUnavailable, RequestException, ArchiveBusy):
                if query(
                    "SELECT 1 FROM race_evidence WHERE session_id=%s AND source='OpenF1'",
                    (session,),
                    fetch=True,
                ):
                    # A failed read is not a timing revision. Keep the last measured snapshot.
                    raise
        if not rows:
            rows = fast_timing(race)
            source = "FastF1"
        if not any(r.get("duration") and r.get("end") for r in rows):
            raise ReplayUnavailable(
                "Line-crossing times have not been published for this race."
            )
        rows = sorted(include_elapsed_times(rows, stored_crossings(session)), key=lambda r: (r["driver"], r["lap"]))
        keys = [(r["driver"], r["lap"]) for r in rows]
        if len(keys) != len(set(keys)):
            raise ValueError("Duplicate lap identities in timing feed")
        checksum = hashlib.sha256(
            json.dumps([source, rows], sort_keys=True, allow_nan=False).encode()
        ).hexdigest()
        with transaction():
            query(
                "SELECT pg_advisory_xact_lock(hashtext(%s))", ("evidence:" + session,)
            )
            prior = query(
                "SELECT checksum,revision FROM race_evidence WHERE session_id=%s",
                (session,),
                fetch=True,
            )
            if prior and prior[0]["checksum"] == checksum:
                query(
                    "UPDATE race_evidence SET checked_at=now() WHERE session_id=%s",
                    (session,),
                )
                return
            moments = find_moments(rows)
            history = PitHistory(rows).results
            summary = dict(moments=moments, decisions=history, lap_count=len(rows))
            revision = prior[0]["revision"] + 1 if prior else 1
            write_rows(
                """INSERT INTO lap_evidence AS old(session_id,driver,lap,timing) VALUES %s
                ON CONFLICT(session_id,driver,lap) DO UPDATE SET timing=excluded.timing,
                car=NULL,position=NULL,samples=NULL,trace_source=NULL,checked_at=NULL,retry_at=now(),
                last_car_success=NULL,last_position_success=NULL
                WHERE (old.timing->'start',old.timing->'duration',old.timing->'number',old.timing->'key')
                IS DISTINCT FROM (excluded.timing->'start',excluded.timing->'duration',excluded.timing->'number',excluded.timing->'key')""",
                [(session, r["driver"], r["lap"], Json(r)) for r in rows],
            )
            # Apply tyre and classification corrections without discarding valid telemetry.
            write_rows(
                """UPDATE lap_evidence l SET timing=v.timing::jsonb FROM (VALUES %s) v(sid,driver,lap,timing)
                       WHERE l.session_id=v.sid AND l.driver=v.driver AND l.lap=v.lap AND l.timing<>v.timing::jsonb""",
                [(session, r["driver"], r["lap"], Json(r)) for r in rows],
            )
            query(
                """DELETE FROM lap_evidence l WHERE session_id=%s AND NOT EXISTS
                     (SELECT 1 FROM unnest(%s::text[],%s::integer[]) k(driver,lap) WHERE k.driver=l.driver AND k.lap=l.lap)""",
                (session, [k[0] for k in keys], [k[1] for k in keys]),
            )
            query(
                """INSERT INTO race_evidence(session_id,checksum,revision,source,report) VALUES(%s,%s,%s,%s,%s)
                ON CONFLICT(session_id) DO UPDATE SET checksum=excluded.checksum,revision=excluded.revision,
                source=excluded.source,report=excluded.report,checked_at=now()""",
                (session, checksum, revision, source, Json(summary)),
            )
            query(
                """INSERT INTO race_evidence_revisions(session_id,revision,source,checksum,summary)
                     VALUES(%s,%s,%s,%s,%s)""",
                (session, revision, source, checksum, Json(summary)),
            )
            for m in moments:
                query(
                    """UPDATE lap_evidence SET retry_at=coalesce(retry_at,now()) WHERE session_id=%s
                         AND driver=ANY(%s) AND lap=%s AND car IS NULL""",
                    (session, [m["a"], m["b"]], m["last"]),
                )


def catalog(session):
    if not query(
        "SELECT 1 FROM race_evidence WHERE session_id=%s", (session,), fetch=True
    ):
        from fastf1.exceptions import DataNotLoadedError
        try:
            publish(session)
        except (ArchiveBusy, ReplayUnavailable, RequestException, DataNotLoadedError):
            # Do not persist this reduced view. Retry the full index on the next read.
            recorded = stored_crossings(session)
            if not recorded:
                raise
            return dict(source=recorded[0]["timing_source"], revision=0, checked_at=None,
                        laps=[dict(r, car=False, position=False, timing_only=True) for r in recorded],
                        moments=[], decisions=[], lap_count=len(recorded), timing_only=True)
    with transaction():
        head = query(
            "SELECT source,checked_at,revision,report FROM race_evidence WHERE session_id=%s FOR SHARE",
            (session,),
            fetch=True,
        )[0]
        laps = query(
            """SELECT driver,lap,(timing->>'duration')::float AS duration,timing->>'compound' AS compound,
                     CASE WHEN timing->>'start' IS NULL THEN false ELSE car END AS car,
                     CASE WHEN timing->>'start' IS NULL THEN false ELSE position END AS position,
                     timing->>'timing_source' AS timing_source,timing->>'start' IS NULL AS timing_only,
                     trace_source,checked_at,last_car_success,last_position_success
                     FROM lap_evidence WHERE session_id=%s ORDER BY driver,lap""",
            (session,),
            fetch=True,
        )
    return dict(
        source=head["source"],
        revision=head["revision"],
        checked_at=head["checked_at"],
        laps=laps,
        **head["report"],
    )


def trace(session, driver, lap, retry=False):
    params = (session, driver, lap)
    key = "session_id=%s AND driver=%s AND lap=%s"
    with transaction():
        found = query(
            "SELECT *,retry_at<=now() AS due FROM lap_evidence WHERE "
            + key
            + " FOR UPDATE",
            params,
            fetch=True,
        )
        if not found:
            raise LookupError("This lap is absent from the timing index.")
        row = found[0]
        # Upgrade older cached comparisons lazily. A concurrent viewer or
        # unavailable supplier still gets the last verified lap immediately.
        old = row["samples"]
        upgrade = old and bool(old["car"]) and "powertrain" not in old and row["due"] is None
        if old is not None and not upgrade and not (retry and row["due"]):
            return dict(**row["samples"], source=row["trace_source"])
        if row["samples"] is None and row["due"] is False:
            if row["checked_at"] is not None:
                raise ArchiveBusy(
                    "The telemetry provider is busy. This lap is queued for another check."
                )
            return {"pending": True}
        query(
            "UPDATE lap_evidence SET retry_at=now()+interval '3 minutes' WHERE " + key,
            params,
        )
    try:
        points = load_trace(event(session), row["timing"])
    except (ArchiveBusy, Timeout, ConnectionError, HTTPError) as exc:
        if isinstance(exc, HTTPError) and (
            exc.response is None or exc.response.status_code not in (429, 502, 503, 504)
        ):
            raise
        query(
            "UPDATE lap_evidence SET retry_at=now()+interval '15 minutes',checked_at=now() WHERE "
            + key,
            params,
        )
        if old:
            return dict(**old, source=row["trace_source"])
        raise ArchiveBusy(
            "The telemetry provider is busy. This lap is queued for another check."
        ) from exc
    source = points.pop("source", "OpenF1" if row["timing"].get("key") else "FastF1")
    if old and source != row["trace_source"] and ((old["car"] and not points["car"]) or (old["xy"] and not points["xy"])):
        return dict(**old, source=row["trace_source"])
    fresh_car, fresh_pos = bool(points["car"]), bool(points["xy"])
    points.setdefault("powertrain", [])
    for field in ("car", "xy", "powertrain"):
        if not points[field] and old and row["trace_source"] == source:
            points[field] = old.get(field, [])
    car, pos = bool(points["car"]), bool(points["xy"])
    updated = query(
        """UPDATE lap_evidence SET samples=%s,car=%s,position=%s,trace_source=%s,checked_at=now(),
             last_car_success=CASE WHEN %s THEN now() ELSE last_car_success END,
             last_position_success=CASE WHEN %s THEN now() ELSE last_position_success END,
             retry_at=CASE WHEN %s THEN NULL ELSE now()+interval '18 hours' END WHERE """
        + key
        + " AND timing=%s RETURNING lap",
        (
            Json(points),
            car,
            pos,
            source,
            fresh_car,
            fresh_pos,
            car and pos,
            *params,
            Json(row["timing"]),
        ),
        fetch=True,
    )
    if not updated:
        return {"pending": True}
    return dict(**points, source=source, catalog_updated=True)


def forecast(session, driver, lap):
    if not query(
        "SELECT 1 FROM race_evidence WHERE session_id=%s", (session,), fetch=True
    ):
        publish(session)
    records = query(
        "SELECT timing FROM lap_evidence WHERE session_id=%s", (session,), fetch=True
    )
    codes = {r["timing"]["driver"] for r in records}
    if driver not in codes:
        matches = query("SELECT code FROM drivers WHERE id=%s", (driver,), fetch=True)
        if not matches or matches[0]["code"] not in codes:
            return None
        driver = matches[0]["code"]
    return PitHistory([r["timing"] for r in records]).predict(driver, lap)


def warm(limit=6):
    from fastf1.exceptions import DataNotLoadedError

    results = []
    updated = set()
    todo = query(
        """SELECT session_id,driver,lap FROM lap_evidence WHERE retry_at<=now()
                 AND (timing->>'duration')::float>0 AND timing->>'start' IS NOT NULL
                 ORDER BY (checked_at IS NULL) DESC,retry_at LIMIT %s""",
        (limit,),
        fetch=True,
    )
    if len(todo) < limit:
        todo += query(
            """SELECT l.session_id,l.driver,l.lap FROM lap_evidence l JOIN sessions s ON s.id=l.session_id
                      WHERE l.retry_at IS NULL AND l.car IS NULL AND (l.timing->>'duration')::float>0
                      AND l.timing->>'start' IS NOT NULL
                      ORDER BY s.date DESC,l.lap,l.driver LIMIT %s""",
            (limit - len(todo),),
            fetch=True,
        )
    deferred = []
    for row in todo:
        try:
            result = trace(row["session_id"], row["driver"], row["lap"], retry=True)
        except ArchiveBusy:
            # The row remains queued. Let the provider recover before taking the next lap.
            deferred.append(dict(row))
            break
        except (ReplayUnavailable, DataNotLoadedError, HTTPError) as exc:
            if isinstance(exc, HTTPError) and (
                exc.response is None or exc.response.status_code not in (404, 408, 425, 429, 500, 502, 503, 504)
            ):
                raise
            # Do not discard a prior good trace, or overwrite a timing revision
            # or a successful foreground read that superseded this lease.
            query(
                """UPDATE lap_evidence SET retry_at=now()+interval '30 minutes',checked_at=now()
                   WHERE session_id=%s AND driver=%s AND lap=%s
                   AND retry_at>now() AND retry_at<=now()+interval '3 minutes'""",
                (row["session_id"], row["driver"], row["lap"]),
            )
            deferred.append(dict(row))
            if isinstance(exc, HTTPError) and exc.response.status_code != 404:
                break
            continue
        if result.get("pending"):
            deferred.append(dict(row))
            continue
        if result.get("catalog_updated"):
            updated.add(row["session_id"])
        results.append(
            [row["driver"], row["lap"], bool(result.get("car")), bool(result.get("xy"))]
        )
    return {"checked": results, "deferred": deferred, "updated_sessions": sorted(updated)}


def publication_health():
    """Check the calendar independently of the last successfully classified race."""
    import fastf1
    import pandas as pd

    now = pd.Timestamp.now(tz="UTC")
    years = {now.year, (now - pd.Timedelta(days=14)).year}
    incomplete = []
    for year in sorted(years):
        schedule = fastf1.get_event_schedule(year, include_testing=False)
        for _, race in schedule.iterrows():
            start = pd.to_datetime(race.get("Session5DateUtc"), utc=True)
            if pd.isna(start) or not pd.Timedelta(days=1) < now - start < pd.Timedelta(
                days=14
            ):
                continue
            status = query(
                """SELECT e.session_id,
                         (SELECT count(DISTINCT driver) FROM lap_evidence l WHERE l.session_id=e.session_id AND car) AS drivers
                         FROM published_race_sync p JOIN race_evidence e ON e.session_id=p.session_id
                         WHERE p.season=%s AND p.round=%s AND EXISTS(SELECT 1 FROM race_results rr
                         WHERE rr.session_id=e.session_id AND rr.position=1)""",
                (year, int(race.RoundNumber)),
                fetch=True,
            )
            if not status or status[0]["drivers"] < 2:
                incomplete.append(
                    {
                        "year": year,
                        "round": int(race.RoundNumber),
                        "event": race.EventName,
                        "missing": "classification or lap index"
                        if not status
                        else "two drivers with measured telemetry",
                    }
                )
    return {
        "status": "incomplete" if incomplete else "complete",
        "sessions": incomplete,
    }


def resolve_calendar_race(session):
    """Resolve only official completed calendar entries exposed by Ghost Battle."""
    import re
    from datetime import datetime, timezone
    from tempfile import TemporaryDirectory
    from app.services.ghost_battle_service import get_available_gps
    from app.ingestion.published_race import sync_round

    match = re.fullmatch(r"(20[0-9]{2})_[\w-]{1,65}_gp_race", session)
    if not match or not 2018 <= int(match[1]) <= datetime.now(timezone.utc).year:
        raise LookupError("Unknown race.")
    race = next(
        (gp for gp in get_available_gps(int(match[1])) if gp["session_id"] == session),
        None,
    )
    if not race:
        raise LookupError("No completed race matches this calendar entry.")
    with _build_locks[hash(session) % len(_build_locks)]:
        stored = query(
            """SELECT s.id FROM races r JOIN sessions s ON r.id=s.race_id
                       WHERE r.year=%s AND r.round=%s AND lower(r.name)=lower(%s) AND lower(s.type)='race'
                       AND EXISTS(SELECT FROM race_results rr WHERE rr.session_id=s.id AND rr.position=1)
                       AND EXISTS(SELECT FROM laps l WHERE l.session_id=s.id AND l.lap_time_ms>0)""",
            (race["year"], race["round"], race["name"]),
            fetch=True,
        )
        if stored:
            return {"session_id": stored[0]["id"]}
        with TemporaryDirectory(prefix="frontwing-archive-") as directory:
            return sync_round(directory, race["year"], race["round"])
