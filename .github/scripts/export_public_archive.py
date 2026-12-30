"""Create independent, season-sized read models, using only published racing records.

Run with PYTHONPATH=ai_services, DATABASE_URL pointing at the verified archive,
and optionally --csv pointing at the Jolpica delayed CSV zip for race-day numbers.
"""
import argparse
import json
import os
from pathlib import Path

import psycopg2
from psycopg2.extras import RealDictCursor
from app.services.ghost_battle_service import WEATHER_SUMMARY_SQL, get_team_color, team_label
from app.services.history_archive import read_archive, download


OUT = Path(__file__).resolve().parents[2] / "frontend" / "public" / "archive"

SESSIONS = f"""
SELECT s.id, s.date::text AS date, r.year, r.round, r.name, c.name AS circuit,
       c.country, p.source AS timing_source,
       ({WEATHER_SUMMARY_SQL} WHERE w.session_id = s.id HAVING count(*) > 0) AS weather
FROM published_race_sync p JOIN sessions s ON s.id=p.session_id
JOIN races r ON r.id=s.race_id LEFT JOIN circuits c ON c.id=r.circuit_id
WHERE lower(s.type)='race' AND r.year>=2018 AND s.date<=CURRENT_DATE
ORDER BY r.year DESC, r.round"""

# Keep the same distance boundary as race_evidence.stored_crossings. Older
# imports can contain extra laps beyond a retirement or disqualification.
ENTRIES = """
SELECT d.id,d.code,d.first_name,d.last_name,c.id AS team_id,c.name AS team,
       rr.position,rr.grid_position,rr.status,rr.points::float,rr.laps_completed,
       d.driver_number,
       ARRAY(SELECT l.lap_time_ms FROM laps l
         WHERE l.session_id=rr.session_id AND l.driver_id=d.id
         AND l.lap_number>0 AND l.lap_time_ms>0
         AND (rr.laps_completed IS NULL OR l.lap_number<=rr.laps_completed)
         ORDER BY l.lap_number) AS times,
       COALESCE((SELECT json_agg(json_build_object('number',stint_number,'compound',compound,
           'first',start_lap,'last',end_lap) ORDER BY stint_number)
         FROM stints WHERE session_id=rr.session_id AND driver_id=d.id),'[]') AS stints
FROM race_results rr JOIN drivers d ON d.id=rr.driver_id
JOIN constructors c ON c.id=rr.constructor_id
WHERE rr.session_id=%s ORDER BY rr.position NULLS LAST, d.code"""


def export(conn, source):
    groups = {}
    with conn.cursor(cursor_factory=RealDictCursor) as cur:
        cur.execute(SESSIONS)
        for event in cur.fetchall():
            key = event["year"], event["round"]
            slug = event["name"].lower().replace(" grand prix", "").replace(" gp", "").strip().replace(" ", "_")
            event["session_id"] = f"{key[0]}_{slug}_gp_race"
            numbers = {r["Abbreviation"]: r["DriverNumber"] for r in source[key][2]} if key in source else {}
            cur.execute(ENTRIES, (event["id"],))
            entries = cur.fetchall()
            if len(entries) < 15 or entries[0]["position"] != 1 or len({r["code"] for r in entries}) != len(entries):
                raise ValueError(f"Invalid classification: {key}")
            for r in entries:
                if len(r["times"]) != r.pop("laps_completed"):
                    raise ValueError(f"Incomplete lap coverage: {key} {r['code']}")
                # Latest rounds may precede the delayed CSV release.
                current = r.pop("driver_number")
                r["number"] = int(numbers.get(r["code"]) or current or 0) or None
                r["team"] = team_label(r["team"], event["year"])
                r["color"] = get_team_color(r["team"])
            event["drivers"] = entries
            groups.setdefault(event["year"], []).append(event)
    return groups


def write_weather(groups):
    """Keep only observed session ranges, separate from the season files."""
    readings = {}
    for races in groups.values():
        for event in races:
            summary = event.pop("weather", None)
            if summary:
                for key in (event["session_id"], event["id"]):
                    readings[key] = summary
    lines = [f"  {json.dumps(key)}: {json.dumps(summary, separators=(',', ':'), allow_nan=False)},"
             for key, summary in sorted(readings.items())]
    target = OUT.parents[1] / "src" / "lib" / "archivedWeather.js"
    target.write_text("// Generated from published race weather by export_public_archive.py.\n"
                      "export default {\n" + "\n".join(lines) + "\n};\n", encoding="utf8")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--csv", type=Path)
    args = parser.parse_args()
    source = read_archive(args.csv.read_bytes() if args.csv else download())
    with psycopg2.connect(os.environ["DATABASE_URL"]) as conn:
        conn.set_session(readonly=True, isolation_level="REPEATABLE READ")
        groups = export(conn, source)
    write_weather(groups)
    latest = groups[max(groups)][-1]
    OUT.mkdir(parents=True, exist_ok=True)
    for year, races in groups.items():
        # One line per race keeps sporting corrections reviewable in git.
        lines = [json.dumps(r, ensure_ascii=False, separators=(",", ":"), allow_nan=False) for r in races]
        (OUT / f"{year}.json").write_text("[\n" + ",\n".join(lines) + "\n]\n", encoding="utf8")
    index = dict(years=list(groups), latest=latest["session_id"], through=latest["date"])
    (OUT / "index.json").write_text(json.dumps(index) + "\n", encoding="utf8")
    races = [r for season in groups.values() for r in season]
    print(index, len(races), "races,", sum(len(d["times"]) for r in races for d in r["drivers"]), "lap times")


if __name__ == "__main__":
    main()
