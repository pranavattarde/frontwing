import json
import re
import time
import unicodedata
from functools import lru_cache
from urllib.request import Request, urlopen


def normalized_name(value):
    text = unicodedata.normalize("NFKD", str(value or "").casefold())
    return " ".join(re.findall(r"[^\W_]+", "".join(c for c in text if not unicodedata.combining(c))))


@lru_cache(maxsize=64)
def _published_events(year, refresh_bucket):
    url = f"https://api.jolpi.ca/ergast/f1/{year}/results/1.json?limit=100"
    with urlopen(Request(url, headers={"User-Agent": "FrontWing race calendar"}), timeout=8) as response:
        races = json.load(response)["MRData"]["RaceTable"]["Races"]
    return tuple(r for r in races if int(r["season"]) == year and r.get("Results"))


def published_events(year):
    return _published_events(int(year), int(time.time() // 300))


def published_rounds(year):
    return {int(r["round"]) for r in published_events(year)}


def match_event(text, races):
    """Prefer the named event or venue. A country alone can host multiple races."""
    query = " " + normalized_name(text) + " "
    candidates = []
    for race in races:
        circuit = race["Circuit"]
        location = circuit["Location"]
        event = normalized_name(race["raceName"]).removesuffix(" grand prix")
        labels = (event, circuit["circuitName"], circuit["circuitId"], location["locality"])
        for label in labels:
            key = normalized_name(label)
            if key and " " + key + " " in query:
                candidates.append((len(key), int(race["round"]), race))
    if not candidates:
        return None
    best = max(score for score, _, _ in candidates)
    matches = {number: race for score, number, race in candidates if score == best}
    return next(iter(matches.values())) if len(matches) == 1 else None


def race_entry_results(year, round_number, event_date):
    """Read the published race classification and verify its season, round and date."""
    url = f"https://api.jolpi.ca/ergast/f1/{int(year)}/{int(round_number)}/results.json"
    with urlopen(Request(url, headers={"User-Agent": "FrontWing race classification"}), timeout=10) as response:
        races = json.load(response)["MRData"]["RaceTable"]["Races"]
    if len(races) != 1:
        return None
    race = races[0]
    if (int(race["season"]), int(race["round"]), race["date"]) != (year, round_number, event_date):
        return None
    rows = sorted(race.get("Results", []), key=lambda row: int(row["position"]))
    if not rows or rows[0]["position"] != "1":
        return None
    return url, rows


def published_classification(year, round_number, event_date):
    recorded = race_entry_results(year, round_number, event_date)
    if not recorded:
        return None
    url, rows = recorded

    def driver(row):
        person = row["Driver"]
        return {"driver": " ".join(filter(None, [person.get("givenName"), person.get("familyName")])),
                "code": person.get("code"), "team": row["Constructor"].get("name")}

    finishers = [{**driver(row), "position": int(row["position"]), "points": float(row["points"]),
                  "time": row.get("Time", {}).get("time") or (row.get("status") if index else None)}
                 for index, row in enumerate(rows[:5])]
    fastest = next((row for row in rows if row.get("FastestLap", {}).get("rank") == "1"), None)
    lap_time = fastest["FastestLap"].get("Time", {}).get("time") if fastest else None
    return {"winner": finishers[0], "podium": finishers[:3], "top_finishers": finishers,
            "fastest_lap": {**driver(fastest), "lap_time": lap_time} if lap_time else None,
            "timing_note": None if finishers[0]["time"] else "Classified duration unavailable",
            "source": "Jolpica F1", "source_url": url}
