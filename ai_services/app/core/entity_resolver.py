import re
from typing import Dict, Any, List, Optional
from app.core.db import execute_query
from app.core.logger import logger

def seed_database_entities():
    """Seeds baseline helper entities into PostgreSQL database tables."""
    try:
        execute_query("""
            INSERT INTO circuits (id, name, location, country, length_km, turns) VALUES
            ('red_bull_ring', 'Red Bull Ring', 'Spielberg', 'Austria', 4.318, 10),
            ('monaco', 'Circuit de Monaco', 'Monte Carlo', 'Monaco', 3.337, 19),
            ('silverstone', 'Silverstone Circuit', 'Silverstone', 'United Kingdom', 5.891, 18),
            ('hungaroring', 'Hungaroring', 'Budapest', 'Hungary', 4.381, 14),
            ('catalunya', 'Circuit de Barcelona-Catalunya', 'Barcelona', 'Spain', 4.657, 14)
            ON CONFLICT (id) DO NOTHING;
        """)
        execute_query("""
            INSERT INTO constructors (id, name, nationality, base_location) VALUES
            ('red_bull', 'Red Bull Racing', 'Austrian', 'Milton Keynes, UK'),
            ('mercedes', 'Mercedes-AMG Petronas F1 Team', 'German', 'Brackley, UK'),
            ('ferrari', 'Scuderia Ferrari', 'Italian', 'Maranello, Italy'),
            ('mclaren', 'McLaren Formula 1 Team', 'British', 'Woking, UK')
            ON CONFLICT (id) DO NOTHING;
        """)
        execute_query("""
            INSERT INTO drivers (id, constructor_id, first_name, last_name, code, driver_number, nationality, dob) VALUES
            ('leclerc', 'ferrari', 'Charles', 'Leclerc', 'LEC', 16, 'Monaco', '1997-10-16'),
            ('sainz', 'ferrari', 'Carlos', 'Sainz', 'SAI', 55, 'Spanish', '1994-09-01'),
            ('verstappen', 'red_bull', 'Max', 'Verstappen', 'VER', 1, 'Dutch', '1997-09-30'),
            ('norris', 'mclaren', 'Lando', 'Norris', 'NOR', 4, 'British', '1999-11-13'),
            ('piastri', 'mclaren', 'Oscar', 'Piastri', 'PIA', 81, 'Australian', '2001-04-06'),
            ('hamilton', 'mercedes', 'Lewis', 'Hamilton', 'HAM', 44, 'British', '1985-01-07'),
            ('russell', 'mercedes', 'George', 'Russell', 'RUS', 63, 'British', '1998-02-15')
            ON CONFLICT (id) DO NOTHING;
        """)
    except Exception as e:
        logger.warning(f"[EntityResolver Seed] Helper entity seed warning: {e}")

# Run seed on module import
seed_database_entities()


class EntityResolver:
    @staticmethod
    def resolve(question: str, state: Dict[str, Any]) -> Dict[str, Any]:
        """
        Resolves planner-extracted entities to database IDs.
        Pipeline: Planner -> entities -> resolver -> resolved ids -> SessionResolver -> session_id
        Does not parse the question string again if entities are provided by Planner.
        """
        ctx = state.get("context") or {}
        planner_entities = dict(state.get("entities") or (state.get("structured_plan") or {}).get("entities") or state.get("planner_entities") or {})
        
        # Fallback to simple extraction from question only if planner_entities is completely empty
        if not planner_entities and question:
            from app.agents.planner import extract_entities
            planner_entities = extract_entities(question)

        if "driver_ids_by_name" in planner_entities:
            ctx = {}  # The semantic parser has already applied conversational hints.

        # Merge caller context BEFORE session and entity resolution runs (FIX 3)
        if not planner_entities.get("grand_prix") and ctx.get("grand_prix"):
            planner_entities["grand_prix"] = ctx["grand_prix"]
        if not planner_entities.get("season") and ctx.get("season"):
            planner_entities["season"] = ctx["season"]
        if not planner_entities.get("drivers") and ctx.get("drivers"):
            planner_entities["drivers"] = list(ctx["drivers"])
        if not planner_entities.get("driver") and ctx.get("driver_id"):
            planner_entities["driver"] = ctx["driver_id"]

        # 1. Season/Year from Planner (preserve None if unspecified by user)
        year_val = planner_entities.get("season") if "season" in planner_entities else planner_entities.get("year")
        if year_val is None and "season" not in planner_entities:
            year_val = state.get("season") or ctx.get("season")
            
        if year_val is not None:
            try:
                year = int(year_val)
            except (ValueError, TypeError):
                year = None
        else:
            year = None

        entities_found = {"year": year}
        db_matches = []
        resolved_ids = {"season": year}

        # 2. Driver Resolution
        driver_input = planner_entities.get("driver") or planner_entities.get("drivers") or state.get("driver") or state.get("drivers") or ctx.get("drivers") or ctx.get("driver_id")
        matched_drivers = []
        if isinstance(driver_input, list):
            matched_drivers = [str(d).lower() for d in driver_input if d]
        elif driver_input:
            matched_drivers = [str(driver_input).lower()]

        drivers_map = {
            "verstappen": ["verstappen", "max", "ver"],
            "norris": ["norris", "lando", "nor"],
            "hamilton": ["hamilton", "lewis", "ham"],
            "leclerc": ["leclerc", "charles", "lec"],
            "sainz": ["sainz", "carlos", "sai"],
            "piastri": ["piastri", "oscar", "pia"],
            "russell": ["russell", "george", "rus"]
        }

        scoped_ids = planner_entities.get("driver_ids_by_name")
        driver_ids = list(scoped_ids.values()) if scoped_ids else []
        for drv_name in ([] if scoped_ids is not None else matched_drivers):
            mapped_id = None
            for key, aliases in drivers_map.items():
                if drv_name in aliases or key == drv_name:
                    mapped_id = key
                    break
            if not mapped_id:
                mapped_id = drv_name

            res = execute_query(
                "SELECT id FROM drivers WHERE id = %s OR code ILIKE %s OR last_name ILIKE %s",
                (mapped_id, f"%{mapped_id}%", f"%{mapped_id}%"), fetch=True
            )
            if res:
                driver_ids.append(res[0]["id"])
                db_matches.append(dict(res[0]))
            else:
                driver_ids.append(mapped_id)

        if driver_ids:
            entities_found["drivers"] = matched_drivers
            resolved_ids["driver_ids"] = driver_ids
            resolved_ids["driver_id"] = driver_ids[0]

        # 3. Constructor Resolution
        constructor_input = planner_entities.get("team") or planner_entities.get("constructor") or state.get("team")
        if constructor_input:
            const_clean = str(constructor_input).lower()
            constructors_map = {
                "ferrari": ["ferrari", "scuderia ferrari"],
                "red_bull": ["red bull", "red_bull", "redbull", "red bull racing"],
                "mercedes": ["mercedes", "mercedes-amg"],
                "mclaren": ["mclaren"]
            }
            mapped_const = const_clean
            for cid, aliases in constructors_map.items():
                if any(alias in const_clean for alias in aliases):
                    mapped_const = cid
                    break

            res = execute_query("SELECT id FROM constructors WHERE id = %s OR name ILIKE %s", (mapped_const, f"%{mapped_const}%"), fetch=True)
            if res:
                resolved_ids["constructor_id"] = res[0]["id"]
                db_matches.append(dict(res[0]))
            else:
                resolved_ids["constructor_id"] = mapped_const

            if scoped_ids is None and not resolved_ids.get("driver_id"):
                drv_rows = execute_query("SELECT id FROM drivers WHERE constructor_id = %s LIMIT 2", (resolved_ids["constructor_id"],), fetch=True)
                if drv_rows:
                    resolved_ids["driver_id"] = drv_rows[0]["id"]
                    resolved_ids["driver_ids"] = [d["id"] for d in drv_rows]

        # 4. Grand Prix & Session Resolution via SessionResolver
        gp_input = planner_entities.get("grand_prix") or planner_entities.get("gp") or state.get("grand_prix") or ctx.get("grand_prix")
        session_type = planner_entities.get("session_type") or state.get("session_type") or "Race"

        # Session resolution only needs session and race metadata (FastF1 loads in 1-2s).
        # Heavy telemetry is retrieved asynchronously or on-demand by TelemetryTool.
        if gp_input:
            entities_found["grand_prix"] = gp_input
            entities_found["session_type"] = session_type

            from app.core.session_resolver import SessionResolver
            if planner_entities.get("session_id") or planner_entities.get("session_status") == "DATA_UNAVAILABLE":
                sess_res = {"status": planner_entities.get("session_status") or "success",
                            "session_id": planner_entities.get("session_id")}
            else:
                sess_res = SessionResolver.resolve_session(
                    grand_prix=gp_input, season=year, session_type=session_type, load_telemetry=False
                )

            if sess_res.get("status") == "success" and sess_res.get("session_id"):
                session_id = sess_res["session_id"]
                resolved_ids["session_id"] = session_id
                db_matches.append({"session_id": session_id, "rows": sess_res.get("rows_returned")})

                race_row = execute_query("SELECT race_id FROM sessions WHERE id = %s", (session_id,), fetch=True)
                if race_row:
                    resolved_ids["race_id"] = race_row[0]["race_id"]
            elif sess_res.get("status") == "DATA_UNAVAILABLE":
                logger.warning(f"[EntityResolver] SessionResolver returned DATA_UNAVAILABLE for gp={gp_input}")
                resolved_ids["status"] = "entity_not_found"

        caller_session_id = ctx.get("session_id") or state.get("session_id")
        if caller_session_id and not gp_input and not resolved_ids.get("session_id"):
            resolved_ids["session_id"] = caller_session_id

        from datetime import datetime, timezone
        import time
        er_start_time = time.time()
        er_start_utc = datetime.now(timezone.utc).isoformat()
        logger.info(f"[ENTITY_RESOLUTION_START] UTC: {er_start_utc} | Resolving planner entities: {planner_entities}")

        print("=========== ENTITY RESOLUTION ===========")
        print(f"Planner Entities: {planner_entities}")
        print(f"Entities Found: {entities_found}")
        print(f"Database Matches: {db_matches}")
        print(f"Resolved IDs: {resolved_ids}")
        print("=========================================")

        er_duration_ms = int((time.time() - er_start_time) * 1000)
        er_end_utc = datetime.now(timezone.utc).isoformat()
        logger.info(f"[ENTITY_RESOLUTION_END] UTC: {er_end_utc} | Latency: {er_duration_ms}ms | Resolved IDs: {resolved_ids}")

        resolved_ids["status"] = resolved_ids.get("status", "resolved")
        return resolved_ids
