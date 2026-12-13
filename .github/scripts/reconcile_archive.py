"""Fill at most two missing classifications per night via the normal briefing reader."""
from collections import Counter
from datetime import datetime, timezone
import json
import re
import sys
from urllib.error import HTTPError
from urllib.parse import quote
from urllib.request import Request, urlopen

API = "https://frontwing-backend.onrender.com/api/"


def read(path):
    request = Request(API + path, headers={"User-Agent": "FrontWing-archive-refresh/1.0"})
    with urlopen(request, timeout=155) as res:
        return json.load(res)


def missing(calendar, standings, today):
    # Legacy imports sometimes used a provisional round number. Do not mistake
    # a conflicting entry for a missing result, or merge two visits to a venue.
    known = {r["session_id"]: r for t in standings["teams"] for r in t["rounds"]}
    titles = {r["name"].casefold() for r in known.values()}
    rounds = {r.get("archive_round", r["round"]) for r in known.values()}
    visits = Counter(g["location"] for g in calendar)
    return [
        g for g in reversed(calendar)
        if g["status"] == "completed" and g["event_date"] < today
        and g["session_id"] not in known and g["round"] not in rounds
        and g["name"].casefold() not in titles
        and g["location"] and visits[g["location"]] == 1
        and re.fullmatch(str(g["year"]) + r"_[\w-]{1,65}_gp_race", g["session_id"])
    ]


def run(refresh=False):
    today = datetime.now(timezone.utc).date()
    latest = read("sessions/insights/teams")
    queue = []
    for year in range(latest["year"], latest["year"] - 3, -1):
        try:
            field = latest if year == latest["year"] else read(f"sessions/insights/teams?year={year}")
        except HTTPError as err:
            if err.code != 404:
                raise
            field = {"teams": []}
        calendar = read(f"ghost-battle/available-gps?year={year}")["gps"]
        gaps = missing(calendar, field, today.isoformat())
        print(year, "eligible missing rounds", [g["round"] for g in gaps])
        queue.extend(gaps)
    if not queue:
        return
    # Rotate even if one upstream event repeatedly fails.
    offset = today.toordinal() % len(queue)
    for gp in (queue[offset:] + queue[:offset])[:2]:
        print("Selected", gp["session_id"], flush=True)
        if not refresh:
            continue
        try:
            race = read("sessions/" + quote(gp["session_id"], safe="") + "/briefing")
            if (race["year"] != gp["year"] or race["name"].casefold() != gp["name"].casefold()
                    or not any(d["position"] == 1 and d["timed_laps"] for d in race["drivers"])):
                raise ValueError("classification and timed winner could not be verified")
            print("Verified", race["id"])
        except (OSError, ValueError, KeyError) as exc:
            print(f"::warning::Historical round {gp['year']}/{gp['round']} incomplete ({exc}).")


if __name__ == "__main__":
    run("--refresh" in sys.argv)
