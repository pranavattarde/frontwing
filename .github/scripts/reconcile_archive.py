"""Compare the complete published GP calendar with stored results and lap timing."""
import argparse
from collections import defaultdict
from datetime import date, datetime, timezone
import re
import unicodedata

from publication import call

FIRST_SEASON = 2018
BATCH_SIZE = 6
SINGLE_LIMIT = 10


def event_key(label):
    # Some older imports were read with Windows OEM encoding.
    if any(c in label for c in ("├", "┬", "╬")):
        try:
            label = label.encode("cp850").decode("utf8")
        except UnicodeError:
            pass
    text = unicodedata.normalize("NFKD", label.casefold())
    name = " ".join(re.findall(r"[a-z0-9]+", "".join(c for c in text if not unicodedata.combining(c))))
    name = re.sub(r" (grand prix|gp)$", "", name)
    return {"brazilian": "sao paulo", "mexican": "mexico city", "us": "united states"}.get(name, name)


def calendar(today):
    years = call("ghost-battle/available-years")["years"]
    # An empty response or a missing year must not turn an outage into a pass.
    if (not years or any(type(y) is not int for y in years)
            or max(years) not in (today.year, today.year - 1)
            or sorted(years) != list(range(FIRST_SEASON, max(years) + 1))):
        raise ValueError("Incomplete list of supported seasons")
    events = {}
    for year in sorted(years, reverse=True):
        gps = call(f"ghost-battle/available-gps?year={year}")["gps"]
        if not gps:
            raise ValueError(f"Missing calendar for {year}")
        for gp in gps:
            if gp["status"] != "completed" or date.fromisoformat(gp["event_date"]) > today:
                continue
            number = gp["round"]
            if (gp["year"] != year or type(number) is not int or not 1 <= number <= 40
                    or (year, number) in events or not event_key(gp["name"])):
                raise ValueError(f"Invalid or duplicate event in {year}")
            events[year, number] = gp
        if not any(y == year for y, _ in events):
            raise ValueError(f"No published races in {year}")
    return events


def complete(gp, row):
    if event_key(gp["name"]) != event_key(row["name"]) or not row.get("session_id") or not row.get("date"):
        return False
    # Evening races can finish on the following UTC date.
    delta = date.fromisoformat(row["date"]) - date.fromisoformat(gp["event_date"])
    drivers = row.get("timed_drivers") or 0
    # Seed fixtures may only cover part of a race. Require a verified publisher
    # source even when a fixture has a winner and some lap samples.
    return (bool(row.get("source")) and abs(delta.days) <= 1 and row["winners"] == 1
            and (row["entrants"] or 0) >= 15 and row["positions"] == row["entrants"] == row["driver_codes"]
            and drivers >= 2 and (row["timed_laps"] or 0) >= drivers and row.get("missing_laps") == 0)


def audit(events):
    rows = defaultdict(list)
    for row in call("sessions/archive/coverage")["races"]:
        rows[row["year"], row["round"]].append(row)
    gaps = []
    for key, gp in events.items():
        matches = rows[key]
        if len(matches) != 1 or not complete(gp, matches[0]):
            gaps.append(key)
    print(f"Verified {len(events) - len(gaps)}/{len(events)} races with a winner and recorded lap times.")
    for season in sorted({year for year, _ in gaps}, reverse=True):
        print(season, "missing or invalid rounds", sorted(n for y, n in gaps if y == season))
    return gaps


def publish(path):
    # Independent batches can still succeed if a single feed is unavailable.
    # Always check what was actually committed, including after a timeout.
    try:
        call("sessions/maintenance/" + path, True, attempts=2)
    except RuntimeError as exc:
        print(f"::warning::{exc}")


def run(refresh=False):
    today = datetime.now(timezone.utc).date()
    events = calendar(today)
    gaps = audit(events)
    if refresh and gaps:
        batches = {(y, n - (n - 1) % BATCH_SIZE) for y, n in gaps}
        for year, first in sorted(batches, reverse=True):
            publish(f"archive-batch/{year}/{first}")
        gaps = audit(events)
        if gaps:
            # A recent race may not be in the delayed dump yet. Bound the
            # individual FastF1 requests and rotate if the source stays unavailable.
            start = today.toordinal() % len(gaps) if len(gaps) > SINGLE_LIMIT else 0
            for year, number in (gaps[start:] + gaps[:start])[:SINGLE_LIMIT]:
                publish(f"archive/{year}/{number}")
            gaps = audit(events)
    if gaps:
        raise SystemExit(f"{len(gaps)} races still lack verified classification or lap timing.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--refresh", action="store_true", help="Publish missing rounds, then audit again.")
    mode.add_argument("--audit", action="store_true", help="Check coverage without publishing (default).")
    run(parser.parse_args().refresh)
