"""Publish verified race data using short-lived GitHub Actions identity tokens."""
from http.client import HTTPException
import json
import os
import re
import sys
from time import sleep
from urllib.error import HTTPError
from urllib.parse import quote
from urllib.request import Request, urlopen

API = "https://frontwing-backend.onrender.com/api/"


def decode(req, timeout):
    with urlopen(req, timeout=timeout) as reply:
        if reply.headers.get("X-FrontWing-Cache", "").strip().lower() == "stale":
            raise ValueError("Stale gateway response")
        return json.load(reply)


def stale(body):
    return isinstance(body, dict) and (
        body.get("stale") or body.get("freshness") == "stale" or
        body.get("refresh_status") == "stale" or body.get("status") in ("stale", "cached_fallback")
    )


def identity():
    url = os.environ["ACTIONS_ID_TOKEN_REQUEST_URL"] + "&audience=frontwing-maintenance"
    req = Request(url, headers={"Authorization": "Bearer " + os.environ["ACTIONS_ID_TOKEN_REQUEST_TOKEN"]})
    return decode(req, 15)["value"]


def call(path, post=False, attempts=4, *, check=None):
    """Retry idempotent maintenance operations. Never log request credentials."""
    for attempt in range(attempts):
        delay = (6, 20, 45, 60)[min(attempt, 3)]
        try:
            req = Request(API + path, method="POST" if post else "GET",
                          headers={"Accept": "application/json", "Cache-Control": "no-cache"})
            if post:
                req.add_header("Authorization", "Bearer " + identity())
            result = decode(req, 158)
            # Stale-on-error documents are usable by readers, but must never
            # acknowledge a successful publication, even when HTTP is 200.
            if stale(result) or (isinstance(result, dict) and stale(result.get("data"))):
                raise ValueError("Stale publication response")
            if check is not None and not check(result):
                raise ValueError("Unexpected response")
            print(f"{path} verified on attempt {attempt + 1}", flush=True)
            return result
        except HTTPError as exc:
            reason = f"HTTP {exc.code}"
            if exc.code not in (408, 425, 429, 500, 502, 503, 504):
                raise RuntimeError(f"{path} returned {reason}") from None
            retry = exc.headers.get("Retry-After", "")
            if retry.isdigit():
                delay = max(delay, min(120, int(retry)))
        except (HTTPException, OSError, ValueError, KeyError, TypeError, AttributeError) as exc:
            reason = type(exc).__name__
        print(f"{path} attempt {attempt + 1} failed ({reason})", flush=True)
        if attempt + 1 < attempts:
            sleep(delay)
    raise RuntimeError(f"{path} failed after {attempts} attempts ({reason})")


def session_id(item):
    key = item.get("session_id") or ""
    if item.get("status") not in ("current", "published") or not re.fullmatch(r"[\w-]{1,100}", key):
        raise ValueError("No verified classified race returned")
    return quote(key, safe="")


def warm():
    result = call("sessions/maintenance/warm-laps", True, check=lambda r: isinstance(r.get("checked"), list))
    print("Telemetry checked", len(result["checked"]), "deferred", len(result.get("deferred", [])))


def timing(session, refresh):
    if refresh:
        call("sessions/" + session + "/evidence/refresh", True,
             check=lambda r: r.get("status") == "checked" and quote(r["session_id"], safe="") == session)
    # A prior attempt may have saved results but failed to create the timing
    # index. Reading the catalogue builds it if missing, even on "current".
    call("sessions/" + session + "/evidence",
         check=lambda r: not r.get("timing_only") and not r.get("incomplete")
         and len({lap["driver"] for lap in r["laps"] if (lap.get("duration") or 0) > 0}) >= 2)


def recent(offset):
    result = call("sessions/reconcile/" + offset, True)
    if result.get("status") == "awaiting_classification":
        if offset == "0":
            health_check()
        return
    session = session_id(result)
    timing(session, refresh=True)
    warm()
    if offset == "0":
        health_check()
        for step in ("replay", "replay/0"):
            for attempt in range(12):
                recording = call("sessions/" + session + "/" + step)
                if not recording.get("pending"):
                    break
                sleep(5)
            if step == "replay":
                valid = (recording.get("duration_s") or 0) > 0 and len(recording.get("centerline", [])) > 30
            else:
                valid = len([d for d in recording.get("drivers", []) if len(d.get("xy", [])) > 1]) >= 2
            if not valid:
                raise RuntimeError("Missing recording for " + session + "/" + step)


def health_check():
    health = call("sessions/maintenance/publication-health", True)
    if health.get("status") != "complete":
        print("Incomplete recent rounds", health.get("sessions"))
        raise RuntimeError("Recent classification, timing or trace coverage incomplete")


def publish():
    expected = os.getenv("PUBLISHED_ROUND")
    hero = call("hero/refresh", True, check=lambda r: r.get("status") == "refreshed"
                and r["data"].get("freshness") == "fresh" and r["data"].get("source") == "fastf1_classification_v2")
    latest = call("sessions/sync-latest", True)
    if latest.get("status") == "awaiting_classification":
        if expected or hero["data"].get("last_race_results"):
            raise RuntimeError("Schedule and classified race disagree")
        return
    key = session_id(latest)
    last = hero["data"]["last_race_results"]
    race = call("sessions/latest/briefing")
    if expected and f"{race['year']}/{race['round']}" != expected:
        # Even if hero and briefing agree, both may still serve a prior race.
        # Fail before saving the public-feed receipt so the next tick retries.
        raise RuntimeError("Latest briefing differs from published round " + expected)
    if (not last or quote(race["id"], safe="") != key or
            (race["year"], race["round"]) != (last["season"], last["round_number"])):
        raise RuntimeError("Schedule and latest briefing refer to different rounds")
    classified = [d["code"] for d in sorted(
        (d for d in race["drivers"] if d["position"] in (1, 2)), key=lambda d: d["position"])]
    if len(classified) != 2 or classified != [d["code"] for d in last["podium"][:2]]:
        raise RuntimeError("Schedule and briefing disagree on the top two finishers")
    timing(key, refresh=latest["status"] == "published")
    replay = call("ghost-battle/refresh-latest", True,
                  check=lambda r: r.get("status") == "published" and len(r.get("driver_codes", [])) == 2)
    if quote(replay["session_id"], safe="") != key or sorted(replay["driver_codes"]) != sorted(classified):
        raise RuntimeError("Replay does not match the latest classified drivers")


def editorial():
    # The runner schedules this from the previous successful refresh time.
    # Delayed GitHub jobs need not land inside a narrow wall-clock window.
    call("editorial/refresh", True, check=lambda r: r.get("status") == "refreshed"
         and bool(items := r["data"]["featured_stories"] + r["data"]["trending_insights"])
         and all(i.get("source_url") and i.get("source_outlet") for i in items))


if __name__ == "__main__":
    task = sys.argv[1]
    if task in ("0", "1", "2"):
        recent(task)
    else:
        {"publish": publish, "editorial": editorial, "warm": warm}[task]()
