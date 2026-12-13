"""Backfill missing races from Jolpica F1's delayed public results and lap-time CSVs."""
from collections import defaultdict
import csv
from datetime import date, datetime, timezone
from functools import lru_cache
import hashlib
from io import BytesIO, TextIOWrapper
import logging
from threading import Lock
from types import SimpleNamespace
from zipfile import ZipFile

import pandas as pd
import requests

from app.core.db import execute_query, transaction
from app.ingestion.published_race import persist
from app.ingestion.weekend import event_key

DUMPS = "https://api.jolpi.ca/data/dumps/download/"
SOURCE = "Jolpica F1 archive"
_download_lock = Lock()
logger = logging.getLogger(__name__)


def download():
    manifest = requests.get(DUMPS, timeout=12)
    manifest.raise_for_status()
    info = manifest.json()["delayed_dumps"]["csv"]
    size = int(info["file_size"])
    if not 0 < size <= 35_000_000:
        raise ValueError("Unexpected archive size")
    data = bytearray()
    with requests.get(DUMPS + "delayed/?dump_type=csv", stream=True, timeout=(8, 35)) as stream:
        stream.raise_for_status()
        for chunk in stream.iter_content(131072):
            data.extend(chunk)
            if len(data) > size:
                raise ValueError("Archive exceeds published size")
    if len(data) != size or hashlib.sha256(data).hexdigest() != info["file_hash"]:
        raise ValueError("Archive integrity check failed")
    return data


def read_archive(data):
    """Read only named CSVs, without extracting files or retaining unrelated seasons."""
    with ZipFile(BytesIO(data)) as archive:
        def rows(table):
            info = archive.getinfo("formula_one_" + table + ".csv")
            if info.file_size > 85_000_000:
                raise ValueError("Unexpected table size")
            with TextIOWrapper(archive.open(info), encoding="utf-8-sig") as handle:
                yield from csv.DictReader(handle)

        seasons = {r["id"]: int(r["year"]) for r in rows("season") if int(r["year"]) >= 2018}
        races = {r["id"]: r for r in rows("round") if r["season_id"] in seasons and r["is_cancelled"] == "f"}
        sessions = {r["id"]: r for r in rows("session") if r["round_id"] in races
                    and r["type"] == "R" and r["is_cancelled"] == "f"}
        teams = {r["id"]: r["name"] for r in rows("team")}
        drivers = {r["id"]: r for r in rows("driver")}
        pairs = {r["id"]: (drivers[r["driver_id"]], teams[r["team_id"]]) for r in rows("teamdriver")}
        entries = {r["id"]: r for r in rows("roundentry") if r["round_id"] in races}
        roster, results, laps = {}, defaultdict(list), defaultdict(list)
        for row in rows("sessionentry"):
            sid = row["session_id"]
            if sid not in sessions:
                continue
            entry = entries[row["round_entry_id"]]
            if entry["round_id"] != sessions[sid]["round_id"]:
                raise ValueError("Entry belongs to another round")
            driver, team = pairs[entry["team_driver_id"]]
            code = driver["abbreviation"]
            roster[row["id"]] = (sid, code)
            results[sid].append(dict(Abbreviation=code, DriverId=driver["reference"],
                                     FirstName=driver["forename"], LastName=driver["surname"],
                                     CountryCode=driver["country_code"], DriverNumber=entry["car_number"],
                                     TeamName=team, Position=row["position"], GridPosition=row["grid"] or None,
                                     LapsCompleted=row["laps_completed"] or None,
                                     Time=row["time"] or None, Status=row["detail"], Points=row["points"]))

        stops = {r["lap_id"] for r in rows("pitstop") if r["session_entry_id"] in roster}
        out_laps = set()
        for row in rows("lap"):
            entry = row["session_entry_id"]
            if entry not in roster or not row["number"]:
                continue
            sid, code = roster[entry]
            number = int(row["number"])
            if row["id"] in stops:
                out_laps.add((sid, code, number + 1))
            if row["time"]:
                laps[sid].append((code, number, row["time"], row["is_deleted"] == "t"))

        index = {}
        for sid, session in sessions.items():
            race = races[session["round_id"]]
            key = seasons[race["season_id"]], int(race["number"])
            if key in index:
                raise ValueError("Ambiguous race in archive")
            index[key] = (race["name"], session["timestamp"], results[sid],
                          [(*lap, (sid, lap[0], lap[1]) in out_laps) for lap in laps[sid]])
        return index


@lru_cache(maxsize=1)
def _daily_index(day):
    return read_archive(download())


def build_session(gp, record):
    name, timestamp, results, laps = record
    start = pd.to_datetime(timestamp, utc=True)
    title = event_key(name.split(" Grand Prix in ")[0])
    aliases = {"brazilian": "sao paulo"}
    if (pd.isna(start) or start.year != gp["year"]
            or abs((start.date() - date.fromisoformat(gp["event_date"])).days) > 1
            or event_key(gp["name"]) not in (title, aliases.get(title))):
        raise ValueError("Archive does not match the scheduled race")
    if len(results) < 15 or len({lap[0] for lap in laps}) < 2:
        raise ValueError("Insufficient classification or timing")
    times = pd.DataFrame(laps, columns=["Driver", "LapNumber", "LapTime", "Deleted", "IsPitOut"])
    times["LapTime"] = pd.to_timedelta(times["LapTime"])
    if (times["LapTime"] <= pd.Timedelta(0)).any() or times.duplicated(["Driver", "LapNumber"]).any():
        raise ValueError("Invalid or duplicate crossing")
    # A lap time is not a sector, compound or car trace.
    for sector in ("Sector1Time", "Sector2Time", "Sector3Time"):
        times[sector] = pd.NaT
    times["Stint"] = float("nan")
    times["Compound"] = "UNKNOWN"
    return SimpleNamespace(date=start, name="Race", weather_data=None, results=pd.DataFrame(results),
                           laps=times.sort_values(["Driver", "LapNumber"]),
                           event=dict(EventName=gp["name"], Location=gp["location"], Country=gp["country"],
                                      RoundNumber=gp["round"], Session5DateUtc=start))


def restore(gp, record, calendar):
    year, number = gp["year"], gp["round"]
    with transaction():
        execute_query("SELECT pg_advisory_xact_lock(hashtext(%s))", (f"weekend:{year}",))
        rows = execute_query("""
            SELECT r.name, s.id, s.date, p.source,
                EXISTS(SELECT FROM race_results rr WHERE rr.session_id=s.id AND rr.laps_completed >
                       (SELECT count(*) FROM laps l WHERE l.session_id=s.id AND l.driver_id=rr.driver_id
                        AND l.lap_number BETWEEN 1 AND rr.laps_completed AND l.lap_time_ms>0)) AS missing,
                (SELECT count(DISTINCT position) FROM race_results WHERE session_id=s.id) AS positions,
                (SELECT count(DISTINCT d.code) FROM race_results rr JOIN drivers d ON d.id=rr.driver_id
                 WHERE session_id=s.id) AS codes,
                (SELECT count(*) FROM race_results WHERE session_id=s.id) AS entrants,
                (SELECT count(*) FROM race_results WHERE session_id=s.id AND position=1) AS winners,
                (SELECT count(DISTINCT driver_id) FROM laps WHERE session_id=s.id AND lap_time_ms>0) AS timed
            FROM races r JOIN sessions s ON s.race_id=r.id
            LEFT JOIN published_race_sync p ON p.session_id=s.id
            WHERE r.year=%s AND r.round=%s AND lower(s.type)='race'""", (year, number), fetch=True)
        if any(event_key(row["name"]) == event_key(gp["name"]) and row["date"]
               and abs((row["date"] - date.fromisoformat(gp["event_date"])).days) <= 1
               and row["source"] and (not row["missing"] or row["source"] != SOURCE)
               and row["codes"] == row["positions"] == row["entrants"] >= 15
               and row["winners"] == 1 and row["timed"] >= 2 for row in rows):
            return {"status": "current"}
        if not record:
            return {"status": "deferred", "reason": "awaiting archive"}
        return persist(build_session(gp, record), year, number, SOURCE, calendar)


def restore_batch(year, first):
    from app.services.ghost_battle_service import get_available_gps
    gps = get_available_gps(year)
    calendar = [(g["name"], g["round"]) for g in gps]
    with _download_lock:
        index = _daily_index(datetime.now(timezone.utc).date())
    output = []
    for gp in gps:
        number = gp["round"]
        if not first <= number < first + 6:
            continue
        try:
            result = restore(gp, index.get((year, number)), calendar)
        except (ValueError, KeyError) as exc:
            logger.warning("Deferring archive %s round %s (%s)", year, number, type(exc).__name__)
            result = {"status": "deferred", "reason": type(exc).__name__}
        output.append({"round": number, **result})
    return {"rounds": output}
