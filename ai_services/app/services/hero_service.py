"""
hero_service.py — FastF1 Event Schedule & IST Conversion Engine
Queries official FastF1 championship calendar, resolves next upcoming GP for the Hero section,
extracts authentic results and classification for the dedicated Last Race Results section,
converts session timestamps to Indian Standard Time (IST, UTC+5:30) and local track time,
and writes live hero & race debrief data to PostgreSQL and Redis.
"""

import os
import sys
import json
import pathlib
import datetime
import zoneinfo
import pandas as pd
from app.services.published_results import published_classification
import psycopg2
from psycopg2.extras import Json

# Safe cache directory resolution in both host and container environments
_curr = pathlib.Path(__file__).resolve()
if (_curr.parents[2] / "cache").exists() or _curr.parents[2].name == "app":
    CACHE_DIR = _curr.parents[2] / "cache"
elif len(_curr.parents) > 3 and (_curr.parents[3] / "ai_services" / "cache").exists():
    CACHE_DIR = _curr.parents[3] / "ai_services" / "cache"
else:
    CACHE_DIR = _curr.parents[2] / "cache"
CIRCUITS_CACHE_DIR = CACHE_DIR / "circuits"

# Circuit registry with authentic metadata
KNOWN_CIRCUITS = {
    "yas_marina": {
        "key": "yas_marina", "name": "Yas Marina Circuit", "location": "Yas Marina, UAE",
        # Formula 1 circuit guide for the layout introduced in 2021.
        "length_km": 5.281, "turns": 16, "drs_zones": None, "lap_record": None
    },
    "madrid": {
        "key": "madrid",
        "name": "Madring Circuit (Madrid)",
        "location": "Madrid, Spain",
        "length_km": 5.474,
        "turns": 20,
        "drs_zones": 2,
        "lap_record": "1:35.587 (Russell, 2026)"
    },
    "barcelona": {
        "key": "barcelona",
        "name": "Circuit de Barcelona-Catalunya",
        "location": "Montmeló, Spain",
        "length_km": 4.657,
        "turns": 14,
        "drs_zones": 2,
        "lap_record": "1:16.330 (Verstappen, 2023)"
    },
    "baku": {
        "key": "baku",
        "name": "Baku City Circuit",
        "location": "Baku, Azerbaijan",
        "length_km": 6.003,
        "turns": 20,
        "drs_zones": 2,
        "lap_record": "1:43.009 (Leclerc, 2019)"
    },
    "monza": {
        "key": "monza",
        "name": "Autodromo Nazionale Monza",
        "location": "Monza, Italy",
        "length_km": 5.793,
        "turns": 11,
        "drs_zones": 2,
        "lap_record": "1:21.046 (Barrichello, 2004)"
    },
    "zandvoort": {
        "key": "zandvoort",
        "name": "Circuit Zandvoort",
        "location": "Zandvoort, Netherlands",
        "length_km": 4.259,
        "turns": 14,
        "drs_zones": 2,
        "lap_record": "1:11.097 (Hamilton, 2021)"
    },
    "silverstone": {
        "key": "silverstone",
        "name": "Silverstone Circuit",
        "location": "Silverstone, United Kingdom",
        "length_km": 5.891,
        "turns": 18,
        "drs_zones": 2,
        "lap_record": "1:27.097 (Verstappen, 2020)"
    },
    "qatar": {
        "key": "qatar",
        "name": "Lusail International Circuit",
        "location": "Lusail, Qatar",
        "length_km": 5.419,
        "turns": 16,
        "drs_zones": 1,
        "lap_record": "1:24.319 (Verstappen, 2023)"
    },
    "spielberg": {
        "key": "spielberg",
        "name": "Red Bull Ring",
        "location": "Spielberg, Austria",
        "length_km": 4.318,
        "turns": 10,
        "drs_zones": 3,
        "lap_record": "1:05.619 (Sainz, 2020)"
    },
    "monaco": {
        "key": "monaco",
        "name": "Circuit de Monaco",
        "location": "Monte Carlo, Monaco",
        "length_km": 3.337,
        "turns": 19,
        "drs_zones": 1,
        "lap_record": "1:12.909 (Hamilton, 2021)"
    },
    "spa": {
        "key": "spa",
        "name": "Circuit de Spa-Francorchamps",
        "location": "Spa-Francorchamps, Belgium",
        "length_km": 7.004,
        "turns": 19,
        "drs_zones": 2,
        "lap_record": "1:46.286 (Bottas, 2018)"
    },
    "bahrain": {
        "key": "bahrain",
        "name": "Bahrain International Circuit",
        "location": "Sakhir, Bahrain",
        "length_km": 5.412,
        "turns": 15,
        "drs_zones": 3,
        "lap_record": "1:31.447 (de la Rosa, 2005)"
    },
    "sepang": {
        "key": "sepang",
        "name": "Sepang International Circuit",
        "location": "Kuala Lumpur / Sepang, Malaysia",
        "length_km": 5.543,
        "turns": 15,
        "drs_zones": 2,
        "lap_record": "1:34.080 (Vettel, 2017)"
    }
}

def resolve_circuit_for_event(event_name, location, country, year):
    """
    Resolve the ACTUAL circuit for that specific year's event from FastF1 event data.
    Never infer circuit from GP name alone — venue changes (e.g. Spanish GP at Madrid in 2026 vs Barcelona in 2025).
    """
    loc = (str(location) or "").lower().strip()
    cny = (str(country) or "").lower().strip()
    ev = (str(event_name) or "").lower().strip()

    # Explicit venue matching by city/location first
    if "madrid" in loc:
        return KNOWN_CIRCUITS["madrid"]
    if "barcelona" in loc or "montmeló" in loc or "montmelo" in loc or ("spain" in cny and year < 2026):
        return KNOWN_CIRCUITS["barcelona"]
    if "baku" in loc or "azerbaijan" in cny:
        return KNOWN_CIRCUITS["baku"]
    if "monza" in loc or "italian" in ev:
        return KNOWN_CIRCUITS["monza"]
    if "zandvoort" in loc or "dutch" in ev or "netherlands" in cny:
        return KNOWN_CIRCUITS["zandvoort"]
    if "silverstone" in loc or "british" in ev or "britain" in cny:
        return KNOWN_CIRCUITS["silverstone"]
    if "lusail" in loc or "qatar" in cny:
        return KNOWN_CIRCUITS["qatar"]
    if "monaco" in loc or "monte carlo" in loc:
        return KNOWN_CIRCUITS["monaco"]
    if "spa" in loc or "francorchamps" in loc or "belgian" in ev:
        return KNOWN_CIRCUITS["spa"]
    if "spielberg" in loc or "austria" in cny:
        return KNOWN_CIRCUITS["spielberg"]
    if "kuala lumpur" in loc or "sepang" in loc or "malaysia" in cny or "malaysia" in ev:
        return KNOWN_CIRCUITS["sepang"]
    if "sakhir" in loc or "bahrain" in cny or "bahrain" in ev:
        return KNOWN_CIRCUITS["bahrain"]

    if year >= 2021 and ("yas marina" in loc or "abu dhabi" in ev):
        return KNOWN_CIRCUITS["yas_marina"]

    # Dynamic fallback based on actual location
    safe_key = loc.replace(" ", "_") if loc else "circuit"
    return {
        "key": safe_key,
        "name": f"{location} Circuit",
        "location": f"{location}, {country}",
        "length_km": None,
        "turns": None,
        "drs_zones": None,
        "lap_record": None
    }

def get_track_geometry(circuit_key):
    """
    Load authentic 2D SVG track geometry extracted from FastF1 telemetry decimeters.
    Returns (has_telemetry, geometry_dict). If no telemetry exists, has_telemetry is False.
    """
    centerline_file = CIRCUITS_CACHE_DIR / f"{circuit_key}_centerline.json"
    if not centerline_file.exists():
        return False, None

    try:
        import numpy as np
        data = json.loads(centerline_file.read_text(encoding="utf-8"))
        pts = np.array(data.get("points", []))
        if len(pts) < 10:
            return False, None

        xs = pts[:, 0]
        ys = pts[:, 2] # in 3D telemetry coordinates, Z is elevation and Y is track lateral / topdown
        min_x, max_x = xs.min(), xs.max()
        min_y, max_y = ys.min(), ys.max()
        pad = 28
        w, h = 480, 260
        scale = min((w - 2 * pad) / max(1e-4, (max_x - min_x)), (h - 2 * pad) / max(1e-4, (max_y - min_y)))
        cx = (min_x + max_x) / 2
        cy = (min_y + max_y) / 2
        svg_pts = [((x - cx) * scale + w / 2, -(y - cy) * scale + h / 2) for x, y in zip(xs, ys)]
        d = f"M {svg_pts[0][0]:.1f} {svg_pts[0][1]:.1f} " + " ".join([f"L {p[0]:.1f} {p[1]:.1f}" for p in svg_pts[1:]]) + " Z"

        return True, {
            "viewBox": f"0 0 {w} {h}",
            "trackPath": d,
            "startFinish": {"x": round(svg_pts[0][0], 1), "y": round(svg_pts[0][1], 1)},
            "totalPoints": len(pts)
        }
    except Exception as e:
        print(f"[HeroService] Geometry extraction note: {e}")
        return False, None

def race_classification(session):
    """Read the classified race duration, official gaps and fastest valid lap."""
    rows = session.results
    if rows is None or rows.empty:
        return None
    rows = rows.dropna(subset=["Position"]).sort_values("Position")
    if rows.empty or int(rows.iloc[0]["Position"]) != 1:
        return None
    winner_time = rows.iloc[0].get("Time")
    if pd.isna(winner_time) and str(rows.iloc[0].get("Status", "")).lower() != "finished":
        return None
    def clock(delta, hours=False):
        millis = round(delta.total_seconds() * 1000)
        seconds, ms = divmod(millis, 1000)
        minutes, seconds = divmod(seconds, 60)
        if hours:
            h, minutes = divmod(minutes, 60)
            return f"{h}:{minutes:02}:{seconds:02}.{ms:03}"
        return f"{minutes}:{seconds:02}.{ms:03}"
    finishers = []
    for _, row in rows.head(5).iterrows():
        pos, delta = int(row["Position"]), row.get("Time")
        time_text = (clock(winner_time, True) if pd.notna(winner_time) else None) if pos == 1 else (
            f"+{delta.total_seconds():.3f}s" if pd.notna(delta) else str(row.get("Status") or "") or None)
        finishers.append({"position": pos, "driver": row.get("FullName"), "code": row.get("Abbreviation"),
                          "team": row.get("TeamName"), "time": time_text,
                          "points": float(row["Points"]) if pd.notna(row.get("Points")) else None})
    fastest = None
    try:
        lap = session.laps.pick_fastest()
        if lap is not None and pd.notna(lap.get("LapTime")):
            driver = rows[rows["Abbreviation"] == lap["Driver"]]
            if not driver.empty:
                driver = driver.iloc[0]
                fastest = {"driver": driver.get("FullName"), "code": lap["Driver"],
                           "team": driver.get("TeamName"), "lap_time": clock(lap["LapTime"])}
    except (AttributeError, KeyError, ValueError):
        pass
    return {"timing_note": "Winner duration unavailable from FastF1" if pd.isna(winner_time) else None,
            "winner": finishers[0], "podium": finishers[:3], "top_finishers": finishers, "fastest_lap": fastest}


def select_weekend(schedule, now_utc, classification_for):
    valid_events = schedule[schedule["EventDate"].notna()].copy()
    if len(valid_events) == 0:
        raise RuntimeError("No valid FastF1 events found.")

    valid_events = valid_events[valid_events["RoundNumber"] > 0].sort_values("RoundNumber")
    race_starts = pd.to_datetime(valid_events["Session5DateUtc"], utc=True)
    started = valid_events[race_starts <= now_utc]
    upcoming_events = valid_events[race_starts > now_utc]
    last_event = None
    extracted_results = None
    current_event = None
    for _, candidate in started.iloc[::-1].iterrows():
        try:
            extracted_results = classification_for(int(candidate["RoundNumber"]))
        except Exception:
            extracted_results = None
        if extracted_results:
            last_event = candidate
            break
        if current_event is None and now_utc - race_starts[candidate.name] < datetime.timedelta(hours=6):
            current_event = candidate
        if len(started) > 1 and candidate.name != started.index[-1]:
            break
    if current_event is not None:
        hero_event, timing_status = current_event, "AWAITING_CLASSIFICATION"
    elif not upcoming_events.empty:
        hero_event, timing_status = upcoming_events.iloc[0], "UPCOMING_RACE_WEEKEND"
    elif not started.empty:
        hero_event, timing_status = started.iloc[-1], "SEASON_COMPLETED" if last_event is not None and last_event.name == started.index[-1] else "AWAITING_CLASSIFICATION"
    else:
        raise RuntimeError("No scheduled race weekend is available")

    return hero_event, timing_status, last_event, extracted_results


def fetch_and_save_hero_schedule():
    import fastf1
    if CACHE_DIR.exists():
        try:
            fastf1.Cache.enable_cache(CACHE_DIR)
        except Exception:
            pass

    now_utc = datetime.datetime.now(datetime.timezone.utc)
    ist_tz = zoneinfo.ZoneInfo("Asia/Kolkata")

    current_year = now_utc.year
    try:
        schedule = fastf1.get_event_schedule(current_year)
    except Exception as e:
        print(f"[HeroService] Warning: Could not fetch {current_year} schedule ({e}), trying previous year...")
        current_year = current_year - 1
        schedule = fastf1.get_event_schedule(current_year)

    def classification_for(round_number):
        event = schedule.loc[schedule["RoundNumber"] == round_number].iloc[0]
        try:
            recorded = published_classification(current_year, round_number, event["EventDate"].strftime("%Y-%m-%d"))
            if recorded:
                return recorded
        except (ValueError, KeyError, OSError):
            pass
        race = fastf1.get_session(current_year, round_number, "R")
        race.load(telemetry=False, laps=True, weather=False, messages=False)
        return race_classification(race)

    hero_event, timing_status, last_event, extracted_results = select_weekend(schedule, now_utc, classification_for)

    hero_event_name = str(hero_event.get("EventName") or "Grand Prix")
    hero_official_name = str(hero_event.get("OfficialEventName") or hero_event_name)
    hero_location = str(hero_event.get("Location") or "Circuit")
    hero_country = str(hero_event.get("Country") or "World")
    hero_round = int(hero_event.get("RoundNumber") or 1)

    # Resolve circuit using ACTUAL location/event for this year
    hero_circuit = resolve_circuit_for_event(hero_event_name, hero_location, hero_country, current_year)
    has_telemetry, track_geom = get_track_geometry(hero_circuit["key"])

    # Extract all session times and convert to IST (UTC+5:30) and local timezone
    sessions = []
    countdown_target = None

    for i in range(1, 6):
        s_name = hero_event.get(f"Session{i}")
        s_date_utc = hero_event.get(f"Session{i}DateUtc")
        s_date_local = hero_event.get(f"Session{i}Date")
        
        if s_name and s_date_utc is not None and not str(s_date_utc).startswith("NaT"):
            try:
                utc_dt = s_date_utc.to_pydatetime()
                if utc_dt.tzinfo is None:
                    utc_dt = utc_dt.replace(tzinfo=datetime.timezone.utc)
                ist_dt = utc_dt.astimezone(ist_tz)
                
                local_time_str = s_date_local.strftime("%H:%M") if hasattr(s_date_local, "strftime") else ""
                local_full_str = s_date_local.strftime("%d %b, %H:%M %Z") if hasattr(s_date_local, "strftime") else local_time_str

                # Target the earliest future session for countdown
                if utc_dt > now_utc and (countdown_target is None or utc_dt < countdown_target):
                    countdown_target = utc_dt

                sessions.append({
                    "session_num": i,
                    "name": str(s_name),
                    "utc": utc_dt.isoformat(),
                    "ist": ist_dt.strftime("%d %b, %H:%M IST"),
                    "ist_time": ist_dt.strftime("%H:%M IST"),
                    "ist_date": ist_dt.strftime("%d %b"),
                    "local": local_full_str,
                    "local_time": local_time_str,
                })
            except Exception as s_err:
                print(f"[HeroService] Session {i} parse note: {s_err}")

    # Fallback countdown target to race session if all passed or not found
    if not countdown_target and len(sessions) > 0:
        countdown_target = datetime.datetime.fromisoformat(sessions[-1]["utc"])

    # Contextual suggested questions for Hero
    suggested_questions = [
        f"Analyze aerodynamic balance and top speed delta at {hero_circuit['name']}",
        f"Simulate safety car pit window strategy for the {hero_event_name}",
        f"Compare tire degradation wear slopes between medium and hard compounds",
        f"Project undercut delta through Turn 1 at {hero_location}"
    ]

    if "sepang" in hero_circuit["key"] or "malaysia" in hero_circuit["name"].lower():
        hero_headline = f"Tropical Heat & Aerodynamic Efficiency: The Battle at {hero_event_name}"
    elif "bahrain" in hero_circuit["key"] or "sakhir" in hero_circuit["name"].lower():
        hero_headline = f"High-Speed Desert Duel: Night Racing Strategy at {hero_event_name}"
    elif "baku" in hero_circuit["key"]:
        hero_headline = f"Can Ferrari conquer the Baku castle section at the {hero_event_name}?"
    else:
        hero_headline = f"Strategic Mastery and High-Speed Duel at the {hero_event_name}"

    hero_subheadline = f"The AI Race Engineer models aerodynamic telemetry, high-speed braking stability around the circuit, and projected stint degradation."

    # Extract SEPARATE "LAST RACE RESULTS"
    last_race_results = None
    if last_event is not None:
        last_event_name = str(last_event["EventName"])
        last_location = str(last_event["Location"])
        last_country = str(last_event["Country"])
        last_round = int(last_event["RoundNumber"])
        last_date_val = last_event.get("EventDate")
        last_date_str = last_date_val.strftime("%d %b %Y") if hasattr(last_date_val, "strftime") else None

        last_circuit = resolve_circuit_for_event(last_event_name, last_location, last_country, current_year)
        last_has_telem, last_geom = get_track_geometry(last_circuit["key"])

        last_race_results = {
            "event_name": last_event_name,
            "official_event_name": str(last_event.get("OfficialEventName") or last_event_name),
            "round_number": last_round,
            "season": current_year,
            "date": last_date_str,
            "location": f"{last_location}, {last_country}",
            "circuit_name": last_circuit["name"],
            "circuit_key": last_circuit["key"],
            "turns": last_circuit["turns"],
            "track_length_km": last_circuit["length_km"],
            "has_telemetry": last_has_telem,
            "track_geometry": last_geom,
            "timing_note": extracted_results["timing_note"],
            "source": extracted_results.get("source", "FastF1"),
            "source_url": extracted_results.get("source_url"),
            "winner": extracted_results["winner"],
            "fastest_lap": extracted_results["fastest_lap"],
            "podium": extracted_results["podium"],
            "top_finishers": extracted_results["top_finishers"]
        }

    hero_payload = {
        "event_name": hero_event_name,
        "official_event_name": hero_official_name,
        "location": f"{hero_location}, {hero_country}",
        "country": hero_country,
        "round_number": hero_round,
        "season": current_year,
        "timing_status": timing_status,
        "circuit_name": hero_circuit["name"],
        "circuit_key": hero_circuit["key"],
        "track_length_km": hero_circuit["length_km"],
        "turns": hero_circuit["turns"],
        "drs_zones": hero_circuit["drs_zones"],
        "lap_record": hero_circuit["lap_record"],
        "hero_headline": hero_headline,
        "hero_subheadline": hero_subheadline,
        "sessions": sessions,
        "countdown_target": countdown_target.isoformat() if countdown_target else None,
        "has_telemetry": has_telemetry,
        "track_geometry": track_geom,
        "suggested_questions": suggested_questions,
        "last_race_results": last_race_results,
        "source": "fastf1_classification_v2",
        "last_updated": now_utc.isoformat()
    }

    # Save to PostgreSQL
    try:
        db_url = os.environ.get("DATABASE_URL")
        conn = None
        if db_url:
            conn = psycopg2.connect(db_url)
        else:
            db_host = os.environ.get("DB_HOST", "localhost")
            db_port = int(os.environ.get("DB_PORT", "5433"))
            db_user = os.environ.get("DB_USER", "postgres")
            db_pass = os.environ.get("DB_PASSWORD", "postgres")
            db_name = os.environ.get("DB_NAME", "frontwing")
            conn = psycopg2.connect(
                host=db_host,
                port=db_port,
                user=db_user,
                password=db_pass,
                dbname=db_name
            )

        if conn:
            cur = conn.cursor()
            cur.execute(
                """
                INSERT INTO hero_content (
                    id, event_name, official_event_name, location, country,
                    round_number, season, circuit_name, circuit_key, track_length_km,
                    turns, drs_zones, lap_record, hero_headline, hero_subheadline,
                    sessions, suggested_questions, source, timing_status, has_telemetry,
                    track_geometry, last_race_results, countdown_target, last_updated
                ) VALUES (
                    'current', %s, %s, %s, %s,
                    %s, %s, %s, %s, %s,
                    %s, %s, %s, %s, %s,
                    %s, %s, %s, %s, %s,
                    %s, %s, %s, NOW()
                )
                ON CONFLICT (id) DO UPDATE SET
                    event_name = EXCLUDED.event_name,
                    official_event_name = EXCLUDED.official_event_name,
                    location = EXCLUDED.location,
                    country = EXCLUDED.country,
                    round_number = EXCLUDED.round_number,
                    season = EXCLUDED.season,
                    circuit_name = EXCLUDED.circuit_name,
                    circuit_key = EXCLUDED.circuit_key,
                    track_length_km = EXCLUDED.track_length_km,
                    turns = EXCLUDED.turns,
                    drs_zones = EXCLUDED.drs_zones,
                    lap_record = EXCLUDED.lap_record,
                    hero_headline = EXCLUDED.hero_headline,
                    hero_subheadline = EXCLUDED.hero_subheadline,
                    sessions = EXCLUDED.sessions,
                    suggested_questions = EXCLUDED.suggested_questions,
                    source = EXCLUDED.source,
                    timing_status = EXCLUDED.timing_status,
                    has_telemetry = EXCLUDED.has_telemetry,
                    track_geometry = EXCLUDED.track_geometry,
                    last_race_results = EXCLUDED.last_race_results,
                    countdown_target = EXCLUDED.countdown_target,
                    last_updated = NOW();
                """,
                (
                    hero_payload["event_name"],
                    hero_payload["official_event_name"],
                    hero_payload["location"],
                    hero_payload["country"],
                    hero_payload["round_number"],
                    hero_payload["season"],
                    hero_payload["circuit_name"],
                    hero_payload["circuit_key"],
                    hero_payload["track_length_km"],
                    hero_payload["turns"],
                    hero_payload["drs_zones"],
                    hero_payload["lap_record"],
                    hero_payload["hero_headline"],
                    hero_payload["hero_subheadline"],
                    Json(hero_payload["sessions"]),
                    Json(hero_payload["suggested_questions"]),
                    hero_payload["source"],
                    hero_payload["timing_status"],
                    hero_payload["has_telemetry"],
                    Json(hero_payload["track_geometry"]) if hero_payload["track_geometry"] else None,
                    Json(hero_payload["last_race_results"]) if hero_payload["last_race_results"] else None,
                    hero_payload["countdown_target"],
                )
            )

            conn.commit()
            cur.close()
            conn.close()
            print(f"[HeroService] Successfully refreshed hero for next GP: {hero_event_name} (Round {hero_round}) and last completed race: {last_race_results['event_name'] if last_race_results else 'None'}.")
    except Exception as db_save_err:
        raise RuntimeError("Could not publish the race weekend") from db_save_err

    # Invalidate/update Redis cache if available
    try:
        redis_url = os.environ.get("REDIS_URL")
        if redis_url:
            import redis
            r = redis.from_url(redis_url)
            r.setex("cache:f1_hero_content", 3600 * 48, json.dumps(hero_payload))
            print("[HeroService] Updated Redis cache key: cache:f1_hero_content")
    except Exception as red_err:
        print(f"[HeroService] Redis cache update note: {red_err}")

    return hero_payload

if __name__ == "__main__":
    payload = fetch_and_save_hero_schedule()
    print(json.dumps(payload, indent=2))
