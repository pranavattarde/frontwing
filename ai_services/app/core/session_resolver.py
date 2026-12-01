import datetime
import re
from typing import Optional, Dict, Any, List
from app.core.db import execute_query, transaction
from app.core.logger import logger
from app.services.published_results import match_event, published_events
from app.ingestion.fastf1_collector import FastF1Collector

def get_current_f1_season() -> int:
    """The calendar season. Session resolution separately checks published race data."""
    return datetime.datetime.now(datetime.timezone.utc).year


class SessionResolver:
    """
    Single unified SessionResolver for FrontWing MVP.
    Given grand_prix, season, session_type:
    1. Queries PostgreSQL database for existing session and race results.
    2. If missing or 0 results: dynamically downloads via FastF1, persists to PostgreSQL.
    3. Retries DB query and returns verified session_id and metadata.
    4. Returns DATA_UNAVAILABLE if FastF1 download fails.
    """

    @staticmethod
    def _clean_gp_name(gp_name: str) -> Optional[str]:
        if not gp_name:
            return None
        gp_lower = gp_name.lower().strip()
        # Common GP aliases mapping
        gp_alias_map = {
            "austria": "austria",
            "austrian": "austria",
            "spielberg": "austria",
            "red bull ring": "austria",
            "red_bull_ring": "austria",
            "monaco": "monaco",
            "monte carlo": "monaco",
            "monte_carlo": "monaco",
            "hungary": "hungary",
            "hungarian": "hungary",
            "budapest": "hungary",
            "hungaroring": "hungary",
            "british": "silverstone",
            "britain": "silverstone",
            "silverstone": "silverstone",
            "uk": "silverstone",
            "spanish": "spain",
            "spain": "spain",
            "barcelona": "spain",
            "catalunya": "spain",
            "japan": "japan",
            "japanese": "japan",
            "suzuka": "japan",
            "italy": "monza",
            "italian": "monza",
            "monza": "monza",
            "imola": "imola",
            "emilia": "imola",
            "emilia romagna": "imola",
            "belgian": "spa",
            "belgium": "spa",
            "spa": "spa",
            "canadian": "canada",
            "canada": "canada",
            "montreal": "canada",
            "miami": "miami",
            "china": "china",
            "chinese": "china",
            "shanghai": "china",
            "singapore": "singapore",
            "marina bay": "singapore",
            "brazil": "sao paulo",
            "brazilian": "sao paulo",
            "interlagos": "sao paulo",
            "sao paulo": "sao paulo",
            "las vegas": "vegas",
            "vegas": "vegas",
            "qatar": "qatar",
            "lusail": "qatar",
            "abu dhabi": "abu dhabi",
            "yas marina": "abu dhabi",
            "dutch": "zandvoort",
            "netherlands": "zandvoort",
            "zandvoort": "zandvoort",
            "azerbaijan": "baku",
            "baku": "baku",
            "saudi": "jeddah",
            "saudi arabia": "jeddah",
            "jeddah": "jeddah",
            "australia": "australia",
            "australian": "australia",
            "melbourne": "australia",
            "united states": "cota",
            "us": "cota",
            "cota": "cota",
            "austin": "cota",
            "mexico": "mexico",
            "mexican": "mexico",
            "mexico city": "mexico",
            "bahrain": "bahrain",
            "sakhir": "bahrain"
        }
        for alias, key in sorted(gp_alias_map.items(), key=lambda x: len(x[0]), reverse=True):
            if re.search(r"\b" + re.escape(alias) + r"\b", gp_lower):
                return key
            if len(alias) > 3 and alias in gp_lower:
                return key
        clean = re.sub(r"\b(grand prix|gp|race|the)\b", "", gp_lower).strip()
        return clean or gp_lower

    @classmethod
    def _resolve_single_year(
        cls,
        target_year: int,
        grand_prix: Optional[str],
        gp_clean: Optional[str],
        stype_str: str,
        load_telemetry: bool = False
    ) -> Optional[Dict[str, Any]]:
        session_id = cls._query_db_session(target_year, gp_clean, grand_prix or gp_clean, stype_str)
        fastf1_downloaded = False
        rows_inserted = 0

        has_results = False
        if session_id:
            res_cnt = execute_query(
                "SELECT COUNT(*) as cnt FROM race_results WHERE session_id = %s",
                (session_id,), fetch=True
            )
            if res_cnt and res_cnt[0]["cnt"] > 0:
                has_results = True
                rows_inserted = res_cnt[0]["cnt"]

        # 2. If session or results missing: Auto-ingest via FastF1
        if not session_id or not has_results:
            logger.info(f"[SessionResolver] Session missing or unpopulated for year={target_year}, gp={gp_clean}. Triggering FastF1 auto-ingestion (telemetry={load_telemetry})...")
            try:
                collector = FastF1Collector()
                load_res = collector.load_session(target_year, grand_prix or gp_clean, stype_str, load_telemetry=load_telemetry)
                if load_res and load_res.get("session_id"):
                    session_id = load_res["session_id"]
                    fastf1_downloaded = True
                    res_cnt = execute_query(
                        "SELECT COUNT(*) as cnt FROM race_results WHERE session_id = %s",
                        (session_id,), fetch=True
                    )
                    if res_cnt and res_cnt[0]["cnt"] > 0:
                        has_results = True
                        rows_inserted = res_cnt[0]["cnt"]
            except Exception as e:
                logger.warning(f"[SessionResolver] FastF1 download exception for year={target_year}, gp={grand_prix}: {e}")

            if not has_results and stype_str == "Race" and not load_telemetry:
                # A published classification is independently usable while lap feeds are offline.
                import fastf1
                try:
                    event = fastf1.get_session(target_year, grand_prix or gp_clean, "R")
                    if collector._verify_event_matches_query(event, grand_prix or gp_clean):
                        event.load(laps=False, telemetry=False, weather=False, messages=False)
                        if not event.results.empty and event.results["Position"].eq(1).sum() == 1:
                            with transaction():
                                session_id, _ = collector.save_classification(event)
                            fastf1_downloaded = True
                except Exception as exc:
                    logger.warning(f"Classification unavailable for {grand_prix} {target_year}: {exc}")

            # Retry DB query after ingestion
            if not session_id or not has_results:
                session_id = cls._query_db_session(target_year, gp_clean, grand_prix or gp_clean, stype_str)
                if session_id:
                    res_cnt = execute_query(
                        "SELECT COUNT(*) as cnt FROM race_results WHERE session_id = %s",
                        (session_id,), fetch=True
                    )
                    if res_cnt and res_cnt[0]["cnt"] > 0:
                        has_results = True
                        rows_inserted = res_cnt[0]["cnt"]

        if session_id and has_results:
            logger.info(f"[SessionResolver] Resolved session_id={session_id} with {rows_inserted} rows (FastF1 Download: {fastf1_downloaded})")
            return {
                "status": "success",
                "session_id": session_id,
                "rows_returned": rows_inserted,
                "fastf1_downloaded": fastf1_downloaded,
                "season": target_year,
                "grand_prix": grand_prix or gp_clean,
                "session_type": stype_str
            }
        return None

    @classmethod
    def resolve_session(
        cls,
        grand_prix: Optional[str] = None,
        season: Optional[int] = None,
        session_type: str = "Race",
        load_telemetry: bool = False
    ) -> Dict[str, Any]:
        gp_clean = cls._clean_gp_name(grand_prix)
        
        if not gp_clean and not season:
            return {
                "status": "success",
                "session_id": None,
                "rows_returned": 0,
                "fastf1_downloaded": False,
                "season": None,
                "grand_prix": None,
                "session_type": session_type
            }

        session_type_map = {
            "R": "Race", "Q": "Qualifying", "SQ": "Sprint Qualifying",
            "S": "Sprint", "FP1": "FP1", "FP2": "FP2", "FP3": "FP3"
        }
        stype_str = session_type_map.get(session_type.upper(), session_type)

        if season is not None:
            try:
                target_year = int(season)
            except (ValueError, TypeError):
                target_year = get_current_f1_season()
            years_to_try = [target_year]
        else:
            current_season = get_current_f1_season()
            years_to_try = []
            try:
                for yr in range(current_season, 2017, -1):
                    if stype_str != "Race" and yr == current_season:
                        # Practice, sprints and qualifying can finish before Sunday's classification.
                        import fastf1
                        try:
                            weekend = fastf1.get_event(yr, grand_prix)
                            venue = {cls._clean_gp_name(str(weekend.get(field, "")))
                                     for field in ("EventName", "Location", "Country")}
                            start = weekend.get_session_date(stype_str, utc=True)
                            now = datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None)
                            if gp_clean in venue and start is not None and start <= now:
                                years_to_try = [yr]
                                grand_prix = weekend["EventName"]
                                break
                        except (ValueError, KeyError, OSError):
                            pass
                    races = published_events(yr)
                    race = match_event(grand_prix, races)
                    if not race:
                        same_gp = [r for r in races if cls._clean_gp_name(r["raceName"]) == gp_clean]
                        race = same_gp[0] if len(same_gp) == 1 else None
                    if race:
                        # Pin the published edition before checking the local timing archive.
                        # A timing outage must never substitute an earlier year's race.
                        grand_prix = race["raceName"]
                        years_to_try = [yr]
                        break
            except (OSError, ValueError, KeyError) as exc:
                logger.warning(f"Published calendar unavailable for {grand_prix}: {exc}")
                years_to_try = [current_season]

        for yr in years_to_try:
            res = cls._resolve_single_year(yr, grand_prix, gp_clean, stype_str, load_telemetry=load_telemetry)
            if res:
                return res

        fallback_year = next(iter(years_to_try), season or get_current_f1_season())
        logger.warning(f"[SessionResolver] Unable to resolve session for candidate years={years_to_try}, gp={grand_prix}")
        return {
            "status": "DATA_UNAVAILABLE",
            "session_id": None,
            "rows_returned": 0,
            "fastf1_downloaded": False,
            "season": fallback_year,
            "grand_prix": grand_prix or gp_clean,
            "session_type": stype_str
        }

    @classmethod
    def _query_db_session(cls, year, gp_clean, raw_gp, stype_str):
        if not raw_gp:
            return None
        rows = execute_query(
            """SELECT s.id, r.name, c.id AS circuit, c.name AS venue, c.location
               FROM sessions s JOIN races r ON r.id=s.race_id
               LEFT JOIN circuits c ON c.id=r.circuit_id
               WHERE r.year=%s AND lower(s.type)=lower(%s)
               ORDER BY EXISTS(SELECT 1 FROM race_results rr WHERE rr.session_id=s.id) DESC, s.id""",
            (year, stype_str), fetch=True)
        exact = [r for r in rows if r["name"].casefold() == raw_gp.casefold()]
        if exact:
            return exact[0]["id"]
        matches = [r for r in rows if gp_clean in
                   {cls._clean_gp_name(str(r[field] or "").replace("_", " "))
                    for field in ("name", "circuit", "venue", "location")}]
        if matches and len({r["name"].casefold() for r in matches}) == 1:
            return matches[0]["id"]
        return None
