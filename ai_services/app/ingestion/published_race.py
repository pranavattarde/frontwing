"""Publish the latest classified FastF1 race into the shared session archive."""
import hashlib
import json
import sys
from tempfile import TemporaryDirectory
from types import SimpleNamespace

import fastf1
import pandas as pd
from fastf1.exceptions import DataNotLoadedError

from app.core.db import execute_query, transaction
from app.ingestion.fastf1_collector import FastF1Collector
from app.services.replay_archive import ReplayArchive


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
    timing = pd.DataFrame({"Driver": laps.driver_number.map(numbers), "LapNumber": laps.lap_number,
                           "IsPitOut": laps.is_pit_out_lap, "Stint": float("nan"), "Compound": "UNKNOWN"})
    if timing.Driver.isna().any():
        raise ValueError("Published drivers do not match the FastF1 session")
    for key, col in (("LapTime", "lap_duration"), ("Sector1Time", "duration_sector_1"),
                     ("Sector2Time", "duration_sector_2"), ("Sector3Time", "duration_sector_3")):
        timing[key] = pd.to_timedelta(laps[col], unit="s")
    for stint in stints:
        if stint.get("lap_start") is None or stint.get("lap_end") is None:
            continue
        matches = (laps.driver_number == stint["driver_number"]) & laps.lap_number.between(stint["lap_start"], stint["lap_end"])
        timing.loc[matches, "Stint"] = stint["stint_number"]
        timing.loc[matches, "Compound"] = stint.get("compound") or "UNKNOWN"
    return SimpleNamespace(date=session.date, name=session.name, event=session.event, results=session.results,
                           laps=timing, weather_data=None)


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
    session = fastf1.get_session(year, number, "R")
    session.load(laps=True, telemetry=False, weather=True, messages=False)
    source = "FastF1"
    try:
        has_timing = not session.laps.empty and session.laps["LapTime"].notna().any()
    except DataNotLoadedError:
        has_timing = False
    if not has_timing:
        session = archived_timing(session, directory)
        source = "FastF1 classification and OpenF1 laps"
    if session.results.empty or session.laps.empty or not session.laps["LapTime"].notna().any():
        raise ValueError("Race timing is not published yet")
    # Hash only the evidence used by ingestion. Exclude fetch times and dataframe indexes.
    digest = hashlib.sha256(source.encode())
    for table, columns in ((session.results, ["DriverNumber", "Abbreviation", "TeamName", "Position", "GridPosition", "Time", "Status", "Points"]),
                           (session.laps, ["Driver", "LapNumber", "LapTime", "Sector1Time", "Sector2Time", "Sector3Time",
                                           "Compound", "Stint", "TyreLife", "PitInTime", "PitOutTime", "IsPitOut", "Deleted"])):
        digest.update(table[[c for c in columns if c in table]].to_json(orient="values").encode())
    checksum = digest.hexdigest()
    with transaction():
        execute_query("SELECT pg_advisory_xact_lock(hashtext(%s))", (f"published-race:{year}:{number}",))
        existing = execute_query("SELECT session_id,checksum FROM published_race_sync WHERE season=%s AND round=%s", (year, number), fetch=True)
        if existing and existing[0]["checksum"] == checksum:
            execute_query("UPDATE published_race_sync SET checked_at=now() WHERE season=%s AND round=%s", (year, number))
            record_classification(existing[0]["session_id"], checksum, source, session)
            return {"status": "current", "session_id": existing[0]["session_id"], "source": source}
        session_id = FastF1Collector().process_and_save(session)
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
    # In its own process, refresh FastF1's parsed cache without changing active replay readers.
    with TemporaryDirectory(prefix="frontwing-latest-") as directory:
        fastf1.Cache.enable_cache(directory, use_requests_cache=False)
        print(json.dumps(sync_published_race(directory, int(sys.argv[1]) if len(sys.argv) > 1 else 0)))
