"""
ghost_battle_service.py - FastF1 3D Telemetry and Position Data Service for Ghost Battle

Provides authentic F1 position coordinates (X, Y, Z), circuit 3D centerline geometry,
and driver flying lap telemetry for multi-driver ghost battle visualizations.
"""

import sys
import re
import os
import json
import time
import datetime
import logging
from pathlib import Path
import numpy as np
import fastf1
from fastf1.exceptions import DataNotLoadedError
import pandas as pd
from requests import RequestException
from app.services.replay_archive import ArchiveBusy, ReplayArchive, ReplayUnavailable, measured_points, team_label

logger = logging.getLogger(__name__)

# Force UTF-8 stdout encoding on Windows
if sys.platform == 'win32':
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')
    sys.stderr.reconfigure(encoding='utf-8', errors='replace')

try:
    from langsmith import traceable
except ImportError:
    def traceable(*args, **kwargs):
        def decorator(f):
            return f
        return decorator

# Safe cache directory resolution in both host and container environments
current_file = Path(__file__).resolve()
if (current_file.parents[2] / "cache").exists() or current_file.parents[2].name == "app":
    CACHE_DIR_PATH = current_file.parents[2] / "cache"
elif len(current_file.parents) > 3 and (current_file.parents[3] / "ai_services" / "cache").exists():
    CACHE_DIR_PATH = current_file.parents[3] / "ai_services" / "cache"
else:
    CACHE_DIR_PATH = current_file.parents[2] / "cache"

CACHE_DIR = str(CACHE_DIR_PATH)
os.makedirs(CACHE_DIR, exist_ok=True)
try:
    fastf1.Cache.enable_cache(CACHE_DIR)
except Exception as e:
    pass

CIRCUITS_CACHE_DIR = CACHE_DIR_PATH / "circuits"
CIRCUITS_CACHE_DIR.mkdir(parents=True, exist_ok=True)

# Official Team Color Fallbacks
TEAM_COLORS = {
    'red bull': '#3671C6',
    'red bull racing': '#3671C6',
    'ferrari': '#E80020',
    'scuderia ferrari': '#E80020',
    'mercedes': '#27F4D2',
    'mclaren': '#FF8000',
    'aston martin': '#229971',
    'alpine': '#0093CC',
    'williams': '#64C4FF',
    'rb': '#6692FF',
    'racing bulls': '#6692FF',
    'alpha tauri': '#5E8FAA',
    'alphatauri': '#5E8FAA',
    'sauber': '#52E252',
    'kick sauber': '#52E252',
    'alfa romeo': '#C92D4B',
    'haas': '#B6BABD',
    'haas f1 team': '#B6BABD',
    'audi': '#F50537',
    'cadillac': '#909090'
}

def get_team_color(team_name: str, raw_color: str = None) -> str:
    if raw_color and str(raw_color).strip():
        c = str(raw_color).strip()
        if not c.startswith('#'):
            c = f"#{c}"
        if len(c) == 7:
            return c.upper()
    if not team_name:
        return '#00E5FF'
    lower = team_name.lower().strip()
    for k, v in TEAM_COLORS.items():
        if k in lower:
            return v
    return '#00E5FF'


def _race_number(value):
    # FastF1 results store numbers as strings, sometimes floats in partial feeds.
    if pd.isna(value):
        return None
    try:
        number = float(value)
    except (ValueError, TypeError):
        return None
    return int(number) if number.is_integer() and 0 < number < 100 else None


def get_available_years():
    """
    Returns list of seasons with completed race data.
    FastF1 supports rich telemetry for 2018 through current season.
    """
    now = datetime.datetime.now(datetime.timezone.utc)
    current_year = now.year
    newest = current_year if get_available_gps(current_year) else current_year - 1
    return list(range(newest, 2017, -1))


def get_available_gps(year: int):
    """
    Returns only completed Grand Prix from the specified year with results available.
    """
    now = datetime.datetime.now(datetime.timezone.utc)
    schedule = fastf1.get_event_schedule(year, include_testing=False)
    
    from app.services.published_results import published_rounds
    published = published_rounds(year) if year >= now.year else None
    completed_events = []
    if schedule is not None and not schedule.empty:
        for _, row in schedule.iterrows():
            event_date = row['EventDate']
            # Convert to timezone-aware if needed
            if hasattr(event_date, 'tzinfo') and event_date.tzinfo is None:
                event_date = event_date.replace(tzinfo=datetime.timezone.utc)
            
            start = pd.to_datetime(row.get("Session5DateUtc"), utc=True)
            round_num = int(row['RoundNumber']) if 'RoundNumber' in row and str(row['RoundNumber']).isdigit() else 0
            
            if round_num > 0 and pd.notna(start) and start <= now and (published is None or round_num in published):
                event_name = str(row.get('EventName', ''))
                location = str(row.get('Location', ''))
                country = str(row.get('Country', ''))
                
                # Format a canonical session_id: e.g. "2024_british_gp_race"
                clean_name = event_name.lower().replace(' grand prix', '').replace(' gp', '').strip().replace(' ', '_')
                session_id = f"{year}_{clean_name}_gp_race"
                
                completed_events.append({
                    'round': round_num,
                    'year': year,
                    'name': event_name,
                    'location': location,
                    'country': country,
                    'session_id': session_id,
                    'event_date': event_date.strftime('%Y-%m-%d'),
                    'status': 'completed'
                })
                
    return sorted(completed_events, key=lambda x: x['round'])


def parse_session_identifier(session_id: str):
    """
    Parses year and grand prix query name from session_id or identifier.
    e.g. "2024_british_gp_race" -> (2024, "British")
    """
    match = re.fullmatch(r"(\d{4})_(.+?)(?:_gp)?_race", session_id or "")
    if not match:
        raise ValueError("Select a race from the available Grand Prix.")
    return int(match[1]), match[2].replace("_", " ").title()


# One indexed aggregate per published race. A session summary cannot be
# assigned to an individual lap without a common weather and timing clock.
WEATHER_SUMMARY_SQL = """
    SELECT json_build_object(
         'samples', count(*), 'rain', bool_or(rainfall),
         'air', json_build_array(min(air_temperature), max(air_temperature)),
         'track', json_build_array(min(track_temperature), max(track_temperature)))
        FROM weather w"""


def get_drivers_teams(session_id: str):
    """
    Returns authentic driver/team roster who actually competed in that specific session.
    Accounts for real-world driver substitutions (e.g. Bearman, Colapinto, Lawson).
    """
    year, gp_name = parse_session_identifier(session_id)
    
    results = None
    event_name = f"{gp_name} Grand Prix"
    official_event_name = f"Formula 1 {gp_name} Grand Prix {year}"
    source = "FastF1"
    
    from app.core.db import execute_query
    published = execute_query(
        f"""SELECT ({WEATHER_SUMMARY_SQL} WHERE w.session_id = p.session_id HAVING count(*) > 0) AS weather
            FROM published_race_sync p WHERE p.session_id=%s""",
        (session_id,), fetch=True,
    )
    # The publisher already verified this exact round. Serving it from the
    # archive keeps the picker available while external feeds are slow.
    if not published:
        try:
            session = fastf1.get_session(year, gp_name, 'R')
            if year == datetime.datetime.now(datetime.timezone.utc).year:
                from app.services.published_results import race_entry_results
                try:
                    recorded = race_entry_results(year, int(session.event["RoundNumber"]), session.date.strftime("%Y-%m-%d"))
                except (OSError, ValueError, KeyError):
                    recorded = None
                if recorded:
                    results = pd.DataFrame([{
                        "Abbreviation": r["Driver"]["code"], "DriverNumber": r["number"], "FirstName": r["Driver"]["givenName"],
                        "LastName": r["Driver"]["familyName"], "TeamName": r["Constructor"]["name"],
                        "GridPosition": r["grid"], "Position": r["position"]
                    } for r in recorded[1]])
                    source = "Jolpica F1 classification"
            if results is None:
                session.load(telemetry=False, laps=False, weather=False, messages=False)
                results = session.results
            if session.event is not None and 'EventName' in session.event:
                event_name = session.event['EventName']
                official_event_name = getattr(session.event, 'OfficialEventName', event_name)
        except Exception as e:
            logger.warning(f"FastF1 session load failed for {session_id} ({e}), falling back to database")

    teams_dict = {}
    drivers_list = []
    
    if results is not None and not results.empty:
        for _, row in results.iterrows():
            driver_code = str(row.get('Abbreviation', '')).strip().upper()
            if not driver_code:
                continue
                
            driver_num = _race_number(row.get('DriverNumber'))
            first_name = str(row.get('FirstName', '')).strip()
            last_name = str(row.get('LastName', '')).strip()
            full_name = f"{first_name} {last_name}".strip() or str(row.get('FullName', driver_code))
            
            team_name = team_label(str(row.get('TeamName', 'Unknown Team')).strip(), year)
            raw_color = str(row.get('TeamColor', '')).strip()
            team_color = get_team_color(team_name, raw_color)
            
            team_id = team_name.lower().replace(' ', '_').replace('-', '_')
            driver_id = driver_code.lower()
            
            driver_obj = {
                'id': driver_id,
                'code': driver_code,
                'number': driver_num,
                'first_name': first_name,
                'last_name': last_name,
                'name': full_name,
                'team_id': team_id,
                'team_name': team_name,
                'team_color': team_color,
                'grid_position': int(row.get('GridPosition', 0)) if pd.notna(row.get('GridPosition')) else 0,
                'position': int(row.get('Position', 0)) if pd.notna(row.get('Position')) else 0
            }
            
            drivers_list.append(driver_obj)
            
            if team_id not in teams_dict:
                teams_dict[team_id] = {
                    'id': team_id,
                    'name': team_name,
                    'team_name': team_name,
                    'color': team_color,
                    'team_color': team_color,
                    'drivers': []
                }
            teams_dict[team_id]['drivers'].append(driver_obj)
    else:
        # A driver's current profile number can differ from the number they
        # raced with that year. Only use a profile from the race date when
        # there's no number in the archived timing (e.g. a new publication).
        source = "FrontWing session archive"
        db_rows = execute_query('''
            SELECT rr.driver_id, d.code as driver_code,
                   COALESCE(
                     (SELECT e.timing->>'number' FROM lap_evidence e
                      WHERE e.session_id = rr.session_id AND e.driver = d.code
                        AND e.timing->>'number' IS NOT NULL
                      ORDER BY e.lap LIMIT 1),
                     CASE WHEN d.profile_date = s.date THEN d.driver_number::text END
                   ) AS driver_num,
                   d.first_name, d.last_name, 
                   COALESCE(c.name, rr.constructor_id) as team_name,
                   rr.constructor_id, rr.grid_position, rr.position
            FROM race_results rr
            JOIN sessions s ON s.id = rr.session_id
            JOIN drivers d ON d.id = rr.driver_id
            LEFT JOIN constructors c ON (c.id = rr.constructor_id)
            WHERE rr.session_id = %s
            ORDER BY rr.position ASC NULLS LAST
        ''', (session_id,), fetch=True)
        
        if not db_rows:
            raise ValueError(f"No results found for session {session_id}")
            
        for row in db_rows:
            driver_code = str(row.get('driver_code') or '').strip().upper()
            if not driver_code:
                driver_code = str(row.get('driver_id', ''))[:3].upper()
            
            first_name = str(row.get('first_name') or '').strip()
            last_name = str(row.get('last_name') or '').strip()
            full_name = f"{first_name} {last_name}".strip() or driver_code
            team_name = team_label(str(row.get('team_name') or 'Unknown Team').strip(), year)
            team_color = get_team_color(team_name)
            team_id = str(row.get('constructor_id') or team_name).lower().replace(' ', '_').replace('-', '_')
            driver_id = str(row.get('driver_id') or driver_code).lower()
            driver_num = _race_number(row.get('driver_num'))
            
            driver_obj = {
                'id': driver_id,
                'code': driver_code,
                'number': driver_num,
                'first_name': first_name,
                'last_name': last_name,
                'name': full_name,
                'team_id': team_id,
                'team_name': team_name,
                'team_color': team_color,
                'grid_position': int(row.get('grid_position') or 0),
                'position': int(row.get('position') or 0)
            }
            drivers_list.append(driver_obj)
            
            if team_id not in teams_dict:
                teams_dict[team_id] = {
                    'id': team_id,
                    'name': team_name,
                    'team_name': team_name,
                    'color': team_color,
                    'team_color': team_color,
                    'drivers': []
                }
            teams_dict[team_id]['drivers'].append(driver_obj)
        
    teams_list = list(teams_dict.values())
    
    return {
        'status': 'success',
        'session_id': session_id,
        'year': year,
        'grand_prix': event_name,
        'official_name': official_event_name,
        'total_drivers': len(drivers_list),
        'weather': published[0].get('weather') if published else None,
        'source': source,
        'teams': teams_list,
        'drivers': sorted(drivers_list, key=lambda d: (d['position'] if d['position'] > 0 else 99))
    }


def normalize_and_center_3d(points, target_radius=100.0):
    """
    Centers 3D coordinates around (0,0,0) and scales to a uniform viewport bounding size.
    In FastF1, coordinates are typically X (lateral), Y (longitudinal), Z (elevation) in decimeters.
    For Three.js, we map:
      ThreeX = X_norm
      ThreeY = Z_norm (elevation up)
      ThreeZ = Y_norm (depth)
    """
    if not points:
        return [], 1.0, [0, 0, 0]
        
    pts = np.array(points, dtype=np.float64)
    min_coords = pts.min(axis=0)
    max_coords = pts.max(axis=0)
    center = (min_coords + max_coords) / 2.0
    
    # Centered points
    centered = pts - center
    
    # Calculate scale so max lateral/depth span is target_radius * 2
    span_x = max_coords[0] - min_coords[0]
    span_y = max_coords[1] - min_coords[1]
    max_span = max(span_x, span_y, 1.0)
    
    scale = (target_radius * 2.0) / max_span
    
    # Map to Three.js coordinates: [X, Z, Y] * scale
    # where Y in FastF1 becomes Z in Three.js, and Z (elevation) in FastF1 becomes Y in Three.js
    transformed = []
    for p in centered:
        tx = float(round(p[0] * scale, 3))
        ty = float(round(p[2] * scale * 1.5, 3))  # Elevation slight exaggeration for 3D visibility
        tz = float(round(p[1] * scale, 3))
        transformed.append([tx, ty, tz])
        
    return transformed, float(scale), [float(center[0]), float(center[1]), float(center[2])]


@traceable(name="ghost_battle_3d_pipeline", run_type="chain", tags=["ghost-battle"])
def get_ghost_battle_data(session_id: str, driver_ids: list):
    """
    Fetches fastest valid lap telemetry (including X/Y/Z) for selected drivers,
    plus the authentic 3D circuit track centerline.
    Enforces min 2 / max 22 driver selection.
    """
    if not isinstance(driver_ids, list) or len(driver_ids) < 2 or len(driver_ids) > 22:
        raise ValueError(f"Invalid driver selection: minimum 2 and maximum 22 drivers required (received {len(driver_ids) if isinstance(driver_ids, list) else 0}).")
        
    year, gp_name = parse_session_identifier(session_id)
    
    session = fastf1.get_session(year, gp_name, 'R')
    session.load(telemetry=True, laps=True, weather=False, messages=False)
    circuit_key = gp_name.lower().replace(' ', '_')
    archive = ReplayArchive(CACHE_DIR, session.date) if year >= 2023 else None
    try:
        laps = session.laps
    except DataNotLoadedError:
        laps = None
    results = session.results
    processed_drivers = []
    unavailable = []
    raw_centerline_points = None
    for code in dict.fromkeys(str(d).strip().upper() for d in driver_ids):
        rows = results[results["Abbreviation"] == code]
        if rows.empty:
            unavailable.append(code)
            continue
        driver = rows.iloc[0]
        driver_number = _race_number(driver.get("DriverNumber"))
        points = []
        lap_number = compound = None
        if laps is not None and not laps.empty:
            subset = laps[laps["Driver"] == code]
            lap = subset.pick_fastest() if not subset.empty else None
            if lap is not None and pd.notna(lap.get("LapTime")):
                lap_number = int(lap["LapNumber"])
                if pd.notna(lap.get("Compound")):
                    compound = str(lap["Compound"]).strip().upper() or None
                duration = lap["LapTime"].total_seconds()
                sectors = [lap.get(f"Sector{i}Time") for i in (1, 2, 3)]
                sectors = [v.total_seconds() if pd.notna(v) else None for v in sectors]
                try:
                    points = measured_points(lap.get_telemetry(), duration)
                except (KeyError, ValueError, AttributeError, DataNotLoadedError):
                    pass
        source = "FastF1"
        if not points and archive is not None and driver_number is not None:
            try:
                trace = archive.trace(driver_number, lap_number)
            except RequestException as exc:
                raise ArchiveBusy("The position archive could not be reached. Try again shortly.") from exc
            if trace:
                archived_lap, duration, sectors, samples = trace
                if archived_lap != lap_number:
                    compound = None
                lap_number = archived_lap
                points = measured_points(samples, duration)
                source = "OpenF1"
        if not points:
            unavailable.append(code)
            continue
        if raw_centerline_points is None:
            raw_centerline_points = [[p["raw_x"], p["raw_y"], p["raw_z"]] for p in points]
        speeds = [p["s"] for p in points]
        sector_times = [f"{v:.3f}s" if pd.notna(v) else None for v in sectors]
        team = team_label(str(driver["TeamName"]), year)
        processed_drivers.append({
            "driver_id": code.lower(), "code": code, "name": str(driver.get("FullName") or code),
            "number": driver_number, "compound": compound,
            "team_name": team, "team_color": get_team_color(team, driver.get("TeamColor")),
            "lap_time_s": round(duration, 3), "lap_time_str": f"{int(duration // 60)}:{duration % 60:06.3f}",
            "lap_number": lap_number, "sector_1": sector_times[0], "sector_2": sector_times[1],
            "sector_3": sector_times[2], "top_speed": round(max(speeds), 1),
            "avg_speed": round(sum(speeds) / len(speeds), 1), "telemetry": points, "source": source
        })
    if len(processed_drivers) < 2:
        missing = ", ".join(unavailable)
        raise ReplayUnavailable(f"No complete timed lap with position data for {missing}. Select two drivers with recorded laps.")
    # Sort drivers by lap time ascending (P1 first)
    processed_drivers = sorted(processed_drivers, key=lambda d: d['lap_time_s'])
    fastest_time = processed_drivers[0]['lap_time_s']
    for idx, d in enumerate(processed_drivers):
        delta = d['lap_time_s'] - fastest_time
        d['rank'] = idx + 1
        d['delta'] = f"+{delta:.3f}s" if delta > 0.0001 else "FASTEST"
        
    # Normalize 3D track centerline and driver position coordinates using uniform bounds
    normalized_centerline, scale_factor, center_offset = normalize_and_center_3d(raw_centerline_points, target_radius=120.0)
    
    # Apply identical transformation to each driver's telemetry points
    for drv in processed_drivers:
        for pt in drv['telemetry']:
            px = (pt['raw_x'] - center_offset[0]) * scale_factor
            py = (pt['raw_z'] - center_offset[2]) * scale_factor * 1.5
            pz = (pt['raw_y'] - center_offset[1]) * scale_factor
            pt['x'] = round(float(px), 3)
            pt['y'] = round(float(py), 3)
            pt['z'] = round(float(pz), 3)
            # Remove raw coordinates to keep payload compact
            del pt['raw_x']
            del pt['raw_y']
            del pt['raw_z']

    # Cache circuit centerline to disk if not exists
    circuit_cache_file = CIRCUITS_CACHE_DIR / f"{circuit_key}_centerline.json"
    if not circuit_cache_file.exists() and normalized_centerline:
        try:
            with open(circuit_cache_file, 'w', encoding='utf-8') as f:
                json.dump({
                    'circuit_key': circuit_key,
                    'circuit_name': session.event.get("Location", gp_name),
                    'points': normalized_centerline
                }, f)
        except Exception:
            pass

    return {
        'status': 'success',
        'session_id': session_id,
        'year': year,
        'grand_prix': session.event['EventName'],
        'circuit': {
            'name': session.event.get('Location', gp_name),
            'key': circuit_key,
            'centerline': normalized_centerline,
            'total_points': len(normalized_centerline)
        },
        'fastest_lap_time_s': fastest_time,
        'unavailable_drivers': unavailable,
        'fetched_at': datetime.datetime.now(datetime.timezone.utc).isoformat(),
        'drivers': processed_drivers
    }


def main():
    if len(sys.argv) < 2:
        print(json.dumps({'error': 'No action specified'}))
        sys.exit(1)
        
    action = sys.argv[1]
    
    try:
        if action == 'available_years':
            years = get_available_years()
            print(json.dumps({'status': 'success', 'years': years}))
            
        elif action == 'available_gps':
            year = int(sys.argv[2]) if len(sys.argv) > 2 else datetime.datetime.now(datetime.timezone.utc).year
            gps = get_available_gps(year)
            print(json.dumps({'status': 'success', 'year': year, 'gps': gps}))
            
        elif action == 'drivers_teams':
            session_id = sys.argv[2] if len(sys.argv) > 2 else None
            roster = get_drivers_teams(session_id)
            print(json.dumps(roster))
            
        elif action == 'ghost_battle_data':
            if len(sys.argv) > 3:
                session_id = sys.argv[2]
                driver_ids = [d.strip() for d in sys.argv[3].split(',') if d.strip()]
            else:
                try:
                    payload = json.loads(sys.argv[2])
                    session_id = payload.get('session_id')
                    driver_ids = payload.get('driver_ids', [])
                except Exception:
                    session_id = sys.argv[2]
                    driver_ids = []
            data = get_ghost_battle_data(session_id, driver_ids)
            print(json.dumps(data))
            
        else:
            print(json.dumps({'error': f'Unknown action: {action}'}))
            sys.exit(1)
            
    except Exception as e:
        print(json.dumps({'status': 'error', 'message': str(e)}))
        sys.exit(1)

if __name__ == '__main__':
    main()
