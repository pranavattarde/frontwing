"""Read archived OpenF1 samples for a single race and lap when FastF1 lacks positions."""
import math
import time
from pathlib import Path

import numpy as np
import pandas as pd
from requests_cache import CachedSession


class ReplayUnavailable(ValueError):
    """The requested drivers have insufficient published position or timing data."""


class ArchiveBusy(RuntimeError):
    """The replay supplier is temporarily unavailable."""


def team_label(name, year):
    if year >= 2024 and name in {"RB F1 Team", "RB", "Racing Bulls"}:
        return "Racing Bulls" if year >= 2025 else "RB"
    if name == "Red Bull":
        return "Red Bull Racing"
    return name


class ReplayArchive:
    def __init__(self, cache_dir, race_start):
        self.start = pd.to_datetime(race_start, utc=True)
        self.http = CachedSession(str(Path(cache_dir) / "published_replay"), expire_after=300,
                                  allowable_codes=(200,), stale_if_error=False)
        self.session_key = None
        self.laps = None

    def rows(self, endpoint, params):
        url = "https://api.openf1.org/v1/" + endpoint
        for attempt in range(3):
            response = self.http.get(url, params=params, timeout=(4, 12))
            if response.status_code != 429:
                response.raise_for_status()
                return response.json()
            if attempt < 2:
                try:
                    delay = float(response.headers.get("Retry-After", "2"))
                except ValueError:
                    delay = 2
                if delay > 12:
                    break
                time.sleep(max(1, delay))
        raise ArchiveBusy("The position archive is busy. Try again shortly.")

    def load_race(self):
        day = self.start.date()
        sessions = self.rows("sessions", {"year": day.year, "session_name": "Race"})
        matches = [r for r in sessions if abs((pd.Timestamp(r["date_start"]) - self.start).total_seconds()) <= 4 * 3600]
        if len(matches) != 1:
            raise ReplayUnavailable("No archived position session has been published for this race.")
        self.session_key = matches[0]["session_key"]
        self.laps = self.rows("laps", {"session_key": self.session_key})

    def trace(self, number, lap_number=None):
        if self.laps is None:
            self.load_race()
        valid = [row for row in self.laps if str(row["driver_number"]) == str(number)
                 and row.get("date_start") and row.get("lap_duration") and row["lap_duration"] > 0
                 and not row.get("is_pit_out_lap") and (lap_number is None or row["lap_number"] == lap_number)]
        if not valid:
            return None
        lap = min(valid, key=lambda r: r["lap_duration"])
        start = pd.Timestamp(lap["date_start"])
        duration = float(lap["lap_duration"])
        end = start + pd.Timedelta(seconds=duration)
        params = {"session_key": self.session_key, "driver_number": number,
                  "date>": (start - pd.Timedelta(milliseconds=1)).isoformat(), "date<": (end + pd.Timedelta(milliseconds=1)).isoformat()}
        positions = pd.DataFrame(self.rows("location", params))
        cars = pd.DataFrame(self.rows("car_data", params))
        if positions.empty or cars.empty:
            return None
        for frame in (positions, cars):
            frame["date"] = pd.to_datetime(frame["date"], utc=True, format="mixed")
            frame.sort_values("date", inplace=True)
        merged = pd.merge_asof(positions, cars, on="date", direction="nearest", tolerance=pd.Timedelta(seconds=0.6))
        merged = merged.rename(columns={"x": "X", "y": "Y", "z": "Z", "speed": "Speed",
                                        "throttle": "Throttle", "n_gear": "nGear", "brake": "Brake",
                                        "rpm": "RPM", "drs": "DRS"})
        merged["Time"] = merged["date"] - start
        return lap["lap_number"], duration, [lap.get("duration_sector_" + str(i)) for i in (1, 2, 3)], merged


def measured_points(frame, duration):
    required = ["Time", "X", "Y", "Z", "Speed"]
    if frame is None or not set(required).issubset(frame):
        return []
    frame = frame.replace([np.inf, -np.inf], np.nan).dropna(subset=required).sort_values("Time")
    seconds = frame["Time"].dt.total_seconds()
    frame = frame.loc[seconds.between(0, duration)]
    seconds = frame["Time"].dt.total_seconds()
    if len(frame) < 10 or seconds.iloc[0] > 2 or seconds.iloc[-1] < duration - 2 or seconds.diff().max() > 3:
        return []
    if max(frame["X"].max() - frame["X"].min(), frame["Y"].max() - frame["Y"].min()) <= 0:
        return []
    distances = frame.get("Distance")
    if distances is None:
        # Integrate recorded speed (km/h) over time for the distance channel in metres.
        distances = ((frame.Speed.shift() + frame.Speed) / 7.2 * seconds.diff()).fillna(0).cumsum()
    frame = frame.assign(distance=distances)
    indexes = np.linspace(0, len(frame) - 1, min(600, len(frame)), dtype=int)
    points = []
    for _, row in frame.iloc[indexes].iterrows():
        point = {"t": round(row.Time.total_seconds(), 3), "raw_x": float(row.X), "raw_y": float(row.Y),
                 "raw_z": float(row.Z), "s": float(row.Speed), "d": round(float(row.distance), 1)}
        for source, key in (("Throttle", "th"), ("Brake", "br"), ("nGear", "g"), ("RPM", "rpm"), ("DRS", "drs")):
            val = row.get(source)
            if pd.notna(val) and math.isfinite(float(val)):
                point[key] = int(bool(val)) if key == "br" else int(val)
        points.append(point)
    return points
