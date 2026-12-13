"""Publish the latest classified FastF1 race into the shared session archive."""
import argparse
import hashlib
import json
import logging
import time
from tempfile import TemporaryDirectory
from types import SimpleNamespace

import fastf1
import pandas as pd
import requests
from fastf1.exceptions import DataNotLoadedError

from app.core.db import execute_query, transaction
from app.ingestion.fastf1_collector import FastF1Collector
from app.ingestion.weekend import resolve_weekend
from app.services.published_results import race_entry_results
from app.services.replay_archive import ArchiveBusy, ReplayArchive, ReplayUnavailable


def ensure_results(session, year, number):
    """FastF1 can supply a starter roster with no classification when its results feed fails."""
    try:
        results = session.results
    except DataNotLoadedError:
        results = None
    source = "FastF1"
    if not classified(results):
        published = race_entry_results(year, number, session.date.strftime("%Y-%m-%d"))
        if not published:
            raise ValueError("No verified race classification")
        results = pd.DataFrame([{
            "Abbreviation": r["Driver"]["code"], "DriverId": r["Driver"]["driverId"],
            "DriverNumber": r["number"], "FirstName": r["Driver"]["givenName"],
            "LastName": r["Driver"]["familyName"], "TeamName": r["Constructor"]["name"],
            "Position": int(r["position"]), "GridPosition": int(r["grid"]),
            "Points": float(r["points"]), "Status": r.get("status"), "Time": r.get("Time", {}).get("time")
        } for r in published[1]])
        if not classified(results):
            raise ValueError("Incomplete or ambiguous classification")
        source = "Jolpica F1"
    return results, source


def classified(results):
    if results is None or results.empty:
        return False
    for key in ("Position", "DriverNumber", "Abbreviation", "TeamName", "Points"):
        if key not in results or results[key].isna().any() or results[key].astype(str).str.strip().eq("").any():
            return False
    positions = pd.to_numeric(results.Position, errors="coerce")
    numbers = pd.to_numeric(results.DriverNumber, errors="coerce")
    return (positions.eq(1).sum() == 1 and positions.gt(0).all() and positions.is_unique
            and numbers.gt(0).all() and numbers.is_unique and results.Abbreviation.is_unique)


def lap_source(session, timing, weather=None):
    return SimpleNamespace(date=session.date, name=session.name, event=session.event, results=session.results,
                           laps=timing, weather_data=weather)


def historical_timing(session, year, number):
    """Use strictly paginated lap crossings when the older FastF1 archive is offline."""
    url = f"https://api.jolpi.ca/ergast/f1/{year}/{number}/laps.json"
    codes = dict(zip(session.results.DriverId, session.results.Abbreviation))
    laps, total = {}, None
    with requests.Session() as http:
        while total is None or len(laps) < total:
            offset = len(laps)
            if offset:
                time.sleep(.4)
            response = http.get(url, params={"limit": 100, "offset": offset}, timeout=(4, 10))
            response.raise_for_status()
            page = response.json()["MRData"]
            if total is None:
                total = int(page["total"])
            if total != int(page["total"]) or int(page["offset"]) != offset or not 0 < total <= 2500:
                raise ValueError("Inconsistent historical timing pagination")
            race, = page["RaceTable"]["Races"]
            if (int(race["season"]), int(race["round"]), race["date"]) != (year, number, session.date.strftime("%Y-%m-%d")):
                raise ValueError("Historical timing is for a different event")
            for lap in race["Laps"]:
                for row in lap["Timings"]:
                    key = (codes[row["driverId"]], int(lap["number"]))
                    if key in laps:
                        raise ValueError("Duplicate historical lap")
                    laps[key] = pd.Timedelta("0:" + row["time"])
            if len(laps) <= offset or len(laps) > total:
                raise ValueError("Incomplete historical timing response")
    timing = pd.DataFrame([(code, n, duration) for (code, n), duration in laps.items()],
                          columns=["Driver", "LapNumber", "LapTime"])
    for k in ("Sector1Time", "Sector2Time", "Sector3Time"):
        timing[k] = pd.NaT
    return lap_source(session, timing.assign(Compound="UNKNOWN", Stint=float("nan")))


def archived_timing(session, directory):
    archive = ReplayArchive(directory, session.date)
    try:
        archive.load_race()
        stints = archive.rows("stints", {"session_key": archive.session_key})
        laps = pd.DataFrame(archive.laps)
    finally:
        archive.http.close()
    if laps.empty:
        raise ValueError("No published laps for this race")
    numbers = {int(d.DriverNumber): d.Abbreviation for _, d in session.results.iterrows()}
    timing = pd.DataFrame({"Driver": pd.to_numeric(laps.driver_number).map(numbers), "LapNumber": laps.lap_number,
                           "IsPitOut": laps.get("is_pit_out_lap", False), "Stint": float("nan"), "Compound": "UNKNOWN"})
    if timing.Driver.isna().any():
        raise ValueError("Published drivers do not match the FastF1 session")
    for key, col in (("LapTime", "lap_duration"), ("Sector1Time", "duration_sector_1"),
                     ("Sector2Time", "duration_sector_2"), ("Sector3Time", "duration_sector_3")):
        timing[key] = pd.to_timedelta(laps[col], unit="s") if col in laps else pd.NaT
    for stint in stints:
        if stint.get("lap_start") is None or stint.get("lap_end") is None:
            continue
        matches = (laps.driver_number == stint["driver_number"]) & laps.lap_number.between(stint["lap_start"], stint["lap_end"])
        timing.loc[matches, "Stint"] = stint["stint_number"]
        timing.loc[matches, "Compound"] = stint.get("compound") or "UNKNOWN"
    return lap_source(session, timing)


def complete_crossings(session, year, number):
    """Fill holes in a primary timing feed only from the same classified race.

    Timing feeds can omit a driver's first lap or skip part of the field on a
    restart. Check all lap numbers through each driver's last classified lap.
    Preserve original sector, tyre, pit and telemetry evidence.
    """
    date = session.date.strftime("%Y-%m-%d")
    published = race_entry_results(year, number, date)
    if not published:
        return 0
    entrants = {r["Driver"]["code"]: r for r in published[1]}
    identity = {r["Driver"]["driverId"]: code for code, r in entrants.items()}
    if (len(identity) != len(published[1]) or set(entrants) != set(session.results.Abbreviation)
            or any(int(entrants[r.Abbreviation]["number"]) != int(r.DriverNumber)
                   for r in session.results.itertuples())):
        raise ValueError("Crossing roster differs from the primary feed")
    totals = {code: int(r["laps"]) for code, r in entrants.items()}
    if not all(0 <= total <= 200 for total in totals.values()):
        raise ValueError("Invalid classified lap count")
    laps = session.laps
    expected = {(code, n) for code, last in totals.items() for n in range(1, last + 1)}
    measured = laps[laps.LapTime > pd.Timedelta(0)]
    missing = expected.difference(zip(measured.Driver, measured.LapNumber))
    session.results = session.results.assign(LapsCompleted=session.results.Abbreviation.map(totals))
    if not missing:
        return 0
    fixes = {}
    numbers = sorted({n for _, n in missing})
    if len(numbers) > 4:
        # Bound network calls for a large gap by reading the paginated race.
        roster = session.results.assign(DriverId=session.results.Abbreviation.map(
            {code: row["Driver"]["driverId"] for code, row in entrants.items()}))
        full = historical_timing(SimpleNamespace(results=roster, date=session.date, event=session.event,
                                                  name="Race"), year, number)
        fixes = {(r.Driver, r.LapNumber): r.LapTime for r in full.laps.itertuples()
                 if (r.Driver, r.LapNumber) in missing}
    else:
        for n in numbers:
            time.sleep(.4)
            reply = requests.get(f"https://api.jolpi.ca/ergast/f1/{year}/{number}/laps/{n}.json",
                                 params={"limit": 100}, timeout=(4, 8))
            reply.raise_for_status()
            race, = reply.json()["MRData"]["RaceTable"]["Races"]
            lap, = race["Laps"]
            if (int(race["season"]), int(race["round"]), race["date"], int(lap["number"])) != (year, number, date, n):
                raise ValueError("Supplemental timing is for another event or lap")
            for item in lap["Timings"]:
                key = (identity[item["driverId"]], n)
                if key in fixes:
                    raise ValueError("Duplicate crossing")
                if key in missing:
                    fixes[key] = pd.Timedelta("0:" + item["time"])
    if any(pd.isna(v) or v <= pd.Timedelta(0) for v in fixes.values()):
        raise ValueError("Invalid supplemental timing")
    additions = []
    for (code, n), duration in sorted(fixes.items()):
        mask = (laps.Driver == code) & (laps.LapNumber == n)
        if mask.any():
            laps.loc[mask, "LapTime"] = duration
        else:
            additions.append(dict(Driver=code, LapNumber=n, LapTime=duration, IsPitOut=False,
                                  Deleted=False, Stint=float("nan"), Compound="UNKNOWN"))
    if additions:
        # Only an elapsed time was published. Leave sector and clock values null.
        session.laps = pd.concat([pd.DataFrame(laps), pd.DataFrame(additions)], ignore_index=True)
    return len(fixes)


def sync_published_race(directory, offset=0):
    rows = execute_query("SELECT last_race_results FROM hero_content WHERE id='current'", fetch=True)
    last = rows[0]["last_race_results"] if rows else None
    if not last:
        return {"status": "awaiting_classification"}
    year, number = int(last["season"]), int(last["round_number"])
    if offset:
        number -= offset
        if number <= 0:
            year -= 1
            number += int(fastf1.get_event_schedule(year, include_testing=False).RoundNumber.max())
    return sync_round(directory,year,number)


def sync_round(directory, year, number):
    if year < 2018 or year > pd.Timestamp.now(tz="UTC").year or number < 1:
        raise ValueError("Expected an archive season and championship round")
    schedule = fastf1.get_event_schedule(year, include_testing=False)
    calendar = [(r.EventName, int(r.RoundNumber)) for _, r in schedule.iterrows()]
    race = schedule.get_event_by_round(number).get_race()
    if race.date.year != year or int(race.event["RoundNumber"]) != number or pd.to_datetime(race.date, utc=True) > pd.Timestamp.now(tz="UTC"):
        raise ValueError("No completed calendar race matches this year and round")
    try:
        race.load(laps=True, telemetry=False, weather=True, messages=False)
    except (DataNotLoadedError, requests.RequestException, ValueError):
        # Recover only through independent date-checked feeds below.
        pass
    results, source = ensure_results(race, year, number)
    session = SimpleNamespace(date=race.date, name=race.name, event=race.event, results=results)
    try:
        native = race.laps
    except DataNotLoadedError:
        native = None
    if native is not None and not native.empty and native["LapTime"].notna().any():
        try:
            weather = race.weather_data
        except DataNotLoadedError:
            weather = None
        native = native.copy()
        numbers = {int(r.DriverNumber): r.Abbreviation for _, r in results.iterrows()}
        if "DriverNumber" in native:
            mapped = pd.to_numeric(native.DriverNumber, errors="coerce").map(numbers)
            if (mapped.notna() & native.Driver.notna() & mapped.ne(native.Driver)).any():
                raise ValueError("Timing and classification disagree on driver number")
            native["Driver"] = native.Driver.fillna(mapped)
        session = lap_source(session, native, weather)
        if source != "FastF1":
            source += " classification and FastF1 laps"
    else:
        archive = None
        if year >= 2023:
            try:
                archive = archived_timing(session, directory)
            except (ArchiveBusy, ReplayUnavailable, requests.RequestException):
                pass
        if archive is not None:
            session = archive
            source += " classification and OpenF1 laps"
        else:
            session = historical_timing(session, year, number)
            source += " classification and Jolpica F1 laps"
    try:
        if complete_crossings(session, year, number):
            source += " + Jolpica F1 lap times"
    except (KeyError, ValueError, TypeError, OSError, requests.RequestException) as exc:
        # Do not suppress the primary publication while a second feed is late.
        logging.warning("Crossing verification deferred for %s R%s (%s)", year, number, type(exc).__name__)
    return persist(session, year, number, source, calendar)


def persist(session, year, number, source, calendar):
    """Atomically publish a validated race from an official schedule and measured lap times."""
    if session.date.year != year or int(session.event["RoundNumber"]) != number or session.name != "Race":
        raise ValueError("Session identity does not match the requested race")
    if not classified(session.results):
        raise ValueError("Incomplete or ambiguous race results")
    if session.laps.empty or not session.laps["LapTime"].notna().any():
        raise ValueError("Race timing is not published yet")
    if not session.laps.Driver.isin(session.results.Abbreviation).all():
        raise ValueError("Timing contains an entrant missing from the classification")
    # Hash only the evidence used by ingestion. Exclude fetch times and dataframe indexes.
    digest = hashlib.sha256(source.encode())
    for table, columns in ((session.results, ["DriverNumber", "Abbreviation", "TeamName", "Position", "GridPosition", "Time", "Status", "Points", "LapsCompleted"]),
                           (session.laps, ["Driver", "LapNumber", "LapTime", "Sector1Time", "Sector2Time", "Sector3Time",
                                           "Compound", "Stint", "TyreLife", "PitInTime", "PitOutTime", "IsPitOut", "Deleted"])):
        digest.update(table[[c for c in columns if c in table]].to_json(orient="values").encode())
    checksum = digest.hexdigest()
    with transaction():
        race_id = resolve_weekend(session, calendar)
        existing = execute_query("""SELECT p.session_id,p.checksum,s.race_id,
                                  EXISTS(SELECT FROM race_results rr WHERE rr.session_id=p.session_id AND rr.position=1)
                                  AND EXISTS(SELECT FROM laps l WHERE l.session_id=p.session_id AND l.lap_time_ms>0)
                                  AND NOT EXISTS(
                                      SELECT FROM race_results rr WHERE rr.session_id=p.session_id AND rr.laps_completed >
                                      (SELECT count(*) FROM laps l WHERE l.session_id=p.session_id AND l.driver_id=rr.driver_id
                                       AND l.lap_number BETWEEN 1 AND rr.laps_completed AND l.lap_time_ms>0)
                                  ) AS ready
                                  FROM published_race_sync p JOIN sessions s ON s.id=p.session_id
                                  WHERE p.season=%s AND p.round=%s""", (year, number), fetch=True)
        if existing and existing[0]["race_id"] != race_id:
            raise ValueError("Publication key belongs to a different event")
        if existing and existing[0]["ready"] and existing[0]["checksum"] == checksum:
            execute_query("UPDATE published_race_sync SET checked_at=now() WHERE season=%s AND round=%s", (year, number))
            record_classification(existing[0]["session_id"], checksum, source, session)
            return {"status": "current", "session_id": existing[0]["session_id"], "source": source}
        session_id = FastF1Collector().process_and_save(session, race_id=race_id)
        execute_query("UPDATE sessions SET data_revision=data_revision+1 WHERE id=%s", (session_id,))
        execute_query("""INSERT INTO published_race_sync (season,round,session_id,checksum,source) VALUES (%s,%s,%s,%s,%s)
            ON CONFLICT (season,round) DO UPDATE SET session_id=excluded.session_id,checksum=excluded.checksum,
            source=excluded.source,checked_at=now(),updated_at=now()""", (year, number, session_id, checksum, source))
        record_classification(session_id, checksum, source, session)
        return {"status": "published", "session_id": session_id, "source": source}


def record_classification(session_id, checksum, source, session):
    fields = [k for k in ("Abbreviation","Position","Time","Status","Points") if k in session.results]
    query = """INSERT INTO classification_revisions(session_id,revision,checksum,source,classification)
               SELECT id,data_revision,%s,%s,%s::jsonb FROM sessions WHERE id=%s ON CONFLICT DO NOTHING"""
    execute_query(query, (checksum,source,session.results[fields].to_json(orient="records"),session_id))


if __name__ == "__main__":
    cli = argparse.ArgumentParser()
    cli.add_argument("offset", type=int, nargs="?", default=0)
    cli.add_argument("--round", nargs=2, type=int, metavar=("YEAR", "ROUND"))
    args = cli.parse_args()
    # In its own process, refresh FastF1's parsed cache without changing active replay readers.
    with TemporaryDirectory(prefix="frontwing-latest-") as directory:
        fastf1.Cache.enable_cache(directory, use_requests_cache=False)
        result = sync_round(directory, *args.round) if args.round else sync_published_race(directory, args.offset)
        print(json.dumps(result))
