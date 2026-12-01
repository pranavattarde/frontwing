from typing import Optional
from app.core.logger import logger
from app.core.session_resolver import SessionResolver

def load_default_race_weekend(
    year: Optional[int] = None,
    gp_name: Optional[str] = None,
    session_type: str = "R"
) -> Optional[str]:
    """Seed the requested meeting, or the latest published race when no meeting was requested."""
    from app.core.session_resolver import get_current_f1_season
    from app.services.published_results import published_events
    try:
        if not gp_name:
            current = get_current_f1_season()
            races = published_events(year or current)
            if not races and year is None:
                races = published_events(current - 1)
            if not races:
                return None
            latest = max(races, key=lambda race: int(race["round"]))
            gp_name, year = latest["raceName"], int(latest["season"])
        return SessionResolver.resolve_session(gp_name, year, session_type).get("session_id")
    except (OSError, ValueError, KeyError) as exc:
        logger.warning(f"Published race unavailable: {exc}")
        return None


def ensure_session_in_db(
    session_id: Optional[str] = None,
    year: Optional[int] = None,
    gp_name: Optional[str] = None,
    session_type: str = "R"
) -> Optional[str]:
    """
    Ensures that an F1 session is ingested into PostgreSQL database via SessionResolver.
    Returns session_id string or None if unresolvable.
    """
    if session_id:
        return session_id

    resolved = SessionResolver.resolve_session(
        grand_prix=gp_name,
        season=year,
        session_type=session_type
    )
    if resolved.get("status") == "success":
        return resolved.get("session_id")
    return None
