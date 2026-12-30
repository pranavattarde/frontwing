"""Estimate compute use from one dashboard reading without waking PostgreSQL."""
from datetime import datetime, timedelta, timezone
from math import isfinite
import json
import os


def forecast(snapshot, now):
    start, observed, end = (
        datetime.fromisoformat(snapshot[k]) for k in ("start", "as_of", "end")
    )
    if not start < observed <= now < end:
        raise ValueError("Outside current period")
    used, limit = snapshot["used"], snapshot["limit"]
    if any(type(v) not in (int, float) or not isfinite(v) for v in (used, limit)) or used < 0 or limit <= 0:
        raise ValueError("Invalid CU hours")
    projected = used * ((end - start) / (observed - start))
    daily = max(0, limit - used) * (timedelta(days=1) / (end - observed))
    stale = now - observed > timedelta(hours=48)
    text = (
        f"Neon compute at {observed.isoformat()} was {used:.2f}/{limit:.2f} CU-hours. "
        f"Linear estimate {projected:.2f} by {end.date()}. "
        f"Remaining allowance from that reading {daily:.2f} CU-hours/day."
    )
    if stale:
        text += " Reading older than 48 hours. Refresh the snapshot."
    return stale or used >= 0.8 * limit or projected >= limit, text


def report(raw, now):
    if not raw:
        return "No Neon compute reading supplied. Usage unknown."
    try:
        warning, message = forecast(json.loads(raw), now)
    except (ValueError, KeyError, TypeError, OverflowError):
        return "::warning::Missing or expired Neon billing period or invalid compute reading."
    return ("::warning::" if warning else "") + message


if __name__ == "__main__":
    result = report(os.getenv("NEON_COMPUTE_SNAPSHOT"), datetime.now(timezone.utc))
    print(result)
    summary = os.getenv("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a", encoding="utf-8") as output:
            print(result.removeprefix("::warning::"), file=output)
