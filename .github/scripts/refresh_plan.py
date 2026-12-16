"""Decide on the GitHub runner whether a scheduled tick needs the application.

Only public schedule/results feeds are contacted here. An immutable Actions
cache holds a small receipt for the last *successful* publication, never a
credential, a response body, or an application URL supplied by the feed.
"""
from datetime import datetime, timedelta, timezone
from hashlib import sha256
from http.client import HTTPException
import json
import os
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen


CHECKPOINT = timedelta(hours=6)  # Both schedule and editorial expire at 12h.
NIGHTLY = "31 3 * * *"


def public_json(url):
    req = Request(url, headers={"User-Agent": "FrontWing schedule check", "Accept": "application/json"})
    with urlopen(req, timeout=12) as response:
        return json.load(response)


def schedule(year):
    # FastF1's own column-oriented event feed, including sprint weekends.
    url = f"https://raw.githubusercontent.com/theOehrly/f1schedule/master/schedule_{year}.json"
    try:
        data = public_json(url)
    except HTTPError as exc:
        if exc.code != 404:
            raise
        # A new year may start before FastF1 has published that calendar.
        data = public_json(f"https://raw.githubusercontent.com/theOehrly/f1schedule/master/schedule_{year-1}.json")
        year -= 1
    events = {}
    for key, number in data["round_number"].items():
        if number == 0:  # testing
            continue
        if type(number) is not int or not 1 <= number <= 40 or number in events:
            raise ValueError("Invalid race number")
        offset = data["gmt_offset"][key] or "+00:00"
        dates = [datetime.fromisoformat(value + offset).astimezone(timezone.utc)
                 for i in range(1, 6) if (value := data[f"session{i}_date"][key])]
        if not dates or not data["session5_date"][key] or dates[-1].year != year or dates != sorted(dates):
            raise ValueError("Invalid race dates")
        events[number] = (dates[0], dates[-1])
    if not events:
        raise ValueError("Empty race calendar")
    return data, events


def upstream(now):
    calendar, events = schedule(now.year)
    # Maintain normal cadence throughout each weekend, including an extra
    # day for race classification, timing, late traces and published replays.
    active = any(first - timedelta(hours=1) <= now <= start + timedelta(days=1)
                 for first, start in events.values())
    last = max(((start, number) for number, (_, start) in events.items() if start <= now), default=None)
    results, expected = [], ""
    if last:
        start, number = last
        url = f"https://api.jolpi.ca/ergast/f1/{start.year}/{number}/results.json?limit=100"
        races = public_json(url)["MRData"]["RaceTable"]["Races"]
        if not races:
            # Do not let a missing or delayed classification cause an idle skip.
            active = True
        else:
            race, = races
            if (int(race["season"]), int(race["round"])) != (start.year, number):
                raise ValueError("Different race in published classification")
            results = race["Results"]
            if not results or int(results[0]["position"]) != 1:
                raise ValueError("Missing winner")
            expected = f"{start.year}/{number}"
    digest = sha256(json.dumps([calendar, results], sort_keys=True).encode()).hexdigest()
    return digest, active, expected


def plan(now, prior, *, force=False):
    try:
        last = datetime.fromisoformat(prior.get("checkpoint", ""))
        due = not timedelta(0) <= now - last < CHECKPOINT
    except (AttributeError, TypeError, ValueError):
        due = True
    try:
        digest, active, expected = upstream(now)
    except (HTTPException, OSError, ValueError, TypeError, KeyError, IndexError, AttributeError) as exc:
        # The publisher has independent fallback feeds. Never trust a failed
        # supplier probe as proof that the application is still up to date.
        print("Public calendar check unavailable:", type(exc).__name__)
        digest, active, expected = None, True, ""
    checkpoint = force or due
    publish = checkpoint or active or prior.get("digest") != digest
    receipt = {"digest": digest, "checkpoint": now.isoformat() if checkpoint else prior["checkpoint"]}
    return publish, checkpoint, receipt, expected


def main():
    path = Path(os.environ["RUNNER_TEMP"]) / "frontwing-publication.json"
    try:
        prior = json.loads(path.read_text(encoding="utf-8"))
    except (ValueError, OSError):
        prior = {}
    force = os.environ.get("GITHUB_EVENT_NAME") != "schedule" or os.environ.get("PUBLICATION_CRON") == NIGHTLY
    publish, editorial, receipt, expected = plan(datetime.now(timezone.utc), prior, force=force)
    if publish:
        # The workflow only saves this file after all applicable checks pass.
        path.write_text(json.dumps(receipt), encoding="utf-8")
    else:
        print("Outside race weekend, unchanged schedule and results. No FrontWing request needed.")
    with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as output:
        print(f"publish={str(publish).lower()}", file=output)
        print(f"editorial={str(editorial).lower()}", file=output)
        print(f"expected={expected}", file=output)
        print(f"changed={str(receipt != prior).lower()}", file=output)


if __name__ == "__main__":
    main()
