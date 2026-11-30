import json
from urllib.request import Request, urlopen


def published_rounds(year):
    url = f"https://api.jolpi.ca/ergast/f1/{int(year)}/results/1.json?limit=100"
    with urlopen(Request(url, headers={"User-Agent": "FrontWing race calendar"}), timeout=10) as response:
        races = json.load(response)["MRData"]["RaceTable"]["Races"]
    return {int(r["round"]) for r in races if int(r["season"]) == year and r.get("Results")}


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
