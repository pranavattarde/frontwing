"""Read race crossings and independently validate car and position channels."""

from bisect import bisect_right
from contextlib import contextmanager
from datetime import timedelta
from functools import lru_cache
from requests import HTTPError
from fastf1.exceptions import DataNotLoadedError
from pathlib import Path
import tempfile
import time
from threading import Lock

import fastf1
import numpy as np
import pandas as pd

from app.services.replay_archive import ReplayArchive, ReplayUnavailable


def scalar(value):
    return float(value) if pd.notna(value) and np.isfinite(value) else None


@contextmanager
def archive():
    directory = Path(tempfile.gettempdir()) / "frontwing-lap-archive"
    directory.mkdir(exist_ok=True)
    client = ReplayArchive(directory, "2000-01-01")
    try:
        yield client
    finally:
        client.http.close()


def seconds(date):
    return pd.Timestamp(date).timestamp() if date else None


def open_timing(event):
    with archive() as api:
        races = api.rows("sessions", {"year": event["year"], "session_name": "Race"})
        matches = [
            r
            for r in races
            if abs(pd.Timestamp(r["date_start"]).date() - event["date"])
            <= timedelta(days=1)
        ]
        if len(matches) != 1:
            raise ReplayUnavailable("No matching race timing session.")
        key = matches[0]["session_key"]

        def rows(name):
            return api.rows(name, {"session_key": key})

        roster = {
            r["driver_number"]: r["name_acronym"]
            for r in rows("drivers")
            if r.get("name_acronym")
        }
        laps, stints, positions = rows("laps"), rows("stints"), rows("position")
        pit_entries = {
            (p["driver_number"], p["lap_number"])
            for p in rows("pit")
            if p.get("lap_number")
        }
    changes = {}
    for p in positions:
        if p.get("date") and p.get("position"):
            changes.setdefault(p["driver_number"], []).append(
                (seconds(p["date"]), p["position"])
            )
    for updates in changes.values():
        updates.sort()
    tyres = {}
    for s in stints:
        if not s.get("lap_start") or not s.get("lap_end"):
            continue
        for n in range(s["lap_start"], s["lap_end"] + 1):
            age = s.get("tyre_age_at_start")
            tyres[s["driver_number"], n] = (
                s.get("compound"),
                None if age is None else age + n - s["lap_start"] + 1,
            )
    records = []
    for r in laps:
        number, n = r["driver_number"], r["lap_number"]
        if number not in roster or not n:
            continue
        start, duration = seconds(r.get("date_start")), r.get("lap_duration")
        end = start + duration if start and duration and duration > 0 else None
        updates = changes.get(number, [])
        index = bisect_right(updates, (end, float("inf"))) - 1 if end else -1
        tyre, age = tyres.get((number, n), (None, None))
        records.append(
            dict(
                driver=roster[number],
                number=number,
                lap=n,
                start=start,
                end=end,
                duration=duration,
                pos=updates[index][1] if index >= 0 else None,
                compound=tyre,
                age=age,
                out=bool(r.get("is_pit_out_lap")),
                key=key,
            )
        )
    for r in records:
        r["in"] = (r["number"], r["lap"]) in pit_entries
    return records


def f1_session(event, telemetry=False):
    session = fastf1.get_session(event["year"], event["round"], "R")
    session.load(laps=True, telemetry=telemetry, weather=False, messages=False)
    return session


def fast_timing(event):
    session = f1_session(event)
    records = []
    for _, r in session.laps.iterrows():
        if pd.isna(r.Driver) or pd.isna(r.LapNumber):
            continue
        start = r.LapStartTime.total_seconds()
        duration = scalar(r.LapTime.total_seconds())
        records.append(
            dict(
                driver=r.Driver,
                number=int(r.DriverNumber),
                lap=int(r.LapNumber),
                start=scalar(start),
                end=scalar(r.Time.total_seconds()),
                duration=duration,
                pos=scalar(r.Position),
                compound=r.Compound if pd.notna(r.Compound) else None,
                age=scalar(r.TyreLife),
                out=pd.notna(r.PitOutTime),
                **{"in": pd.notna(r.PitInTime)},
            )
        )
        # FastF1 concatenates the distinct track states seen on this lap.
        # 4 is a physical safety car. 6 and 7 are virtual. Missing, unknown
        # or synthetic laps cannot establish a negative result.
        status = r.get("TrackStatus")
        generated = r.get("FastF1Generated", False)
        if (pd.notna(generated) and not generated and isinstance(status, str)
                and status and set(status) <= set("124567")):
            records[-1]["safety_car"] = "4" in status
    return records


def valid_channel(frame, duration, fields, optional=()):
    if frame.empty or not set(["t", *fields]).issubset(frame.columns):
        return pd.DataFrame()
    frame = (
        frame[["t", *fields, *(k for k in optional if k in frame)]]
        .replace([np.inf, -np.inf], np.nan)
        .dropna(subset=["t", *fields])
        .sort_values("t")
        .drop_duplicates("t")
    )
    frame = frame[frame.t.between(0, duration)]
    if (
        len(frame) < 10
        or frame.t.iloc[0] > 2
        or frame.t.iloc[-1] < duration - 2
        or frame.t.diff().max() > 3
    ):
        return pd.DataFrame()
    return frame


def samples(cars, positions, duration):
    engine = ("n_gear", "rpm", "drs")
    cars = valid_channel(cars, duration, ["speed", "throttle", "brake"], engine)
    positions = valid_channel(positions, duration, ["x", "y"])
    has_position = (
        not positions.empty
        and max(
            positions.x.max() - positions.x.min(), positions.y.max() - positions.y.min()
        )
        > 0
    )
    result = {"car": [], "xy": [], "powertrain": []}
    if has_position:
        reduced = positions.iloc[
            np.linspace(0, len(positions) - 1, min(360, len(positions)), dtype=int)
        ]
        result["xy"] = reduced[["t", "x", "y"]].round(3).values.tolist()
    if not cars.empty:
        distance = (
            ((cars.speed + cars.speed.shift()) / 7.2 * cars.t.diff()).fillna(0).cumsum()
        )
        distance += cars.t.iloc[0] * cars.speed.iloc[0] / 3.6
        if distance.iloc[-1] > 0:
            cars = cars.assign(
                distance=distance, brake=cars.brake.astype(bool).astype(int)
            )
            subset = cars.iloc[
                np.linspace(0, len(cars) - 1, min(500, len(cars)), dtype=int)
            ]
            result["car"] = (
                subset[["distance", "t", "speed", "throttle", "brake"]]
                .round(3)
                .values.tolist()
            )
            if any(k in subset and subset[k].notna().any() for k in engine):
                result["powertrain"] = [
                    [round(t, 3), *(scalar(v) for v in channels)]
                    for t, *channels in subset.reindex(columns=["t", *engine]).itertuples(index=False, name=None)
                ]
    return result


def load_trace(event, lap):
    if not lap["duration"] or lap["start"] is None:
        return {"car": [], "xy": []}
    if lap.get("key"):
        start = pd.Timestamp(lap["start"], unit="s", tz="UTC")
        params = {
            "session_key": lap["key"],
            "driver_number": lap["number"],
            "date>": (start - pd.Timedelta(milliseconds=1)).isoformat(),
            "date<": (
                start + pd.Timedelta(seconds=lap["duration"], milliseconds=1)
            ).isoformat(),
        }
        with archive() as api:

            def frame(name):
                try:
                    frame = pd.DataFrame(api.rows(name, params))
                except HTTPError as exc:
                    if exc.response is None or exc.response.status_code != 404:
                        raise
                    return pd.DataFrame()
                if not frame.empty:
                    frame["t"] = (
                        pd.to_datetime(frame.date, utc=True, format="mixed") - start
                    ).dt.total_seconds()
                    frame["t"] = frame["t"].round(3)
                return frame

            primary = samples(frame("car_data"), frame("location"), lap["duration"])
        if primary["car"] and primary["xy"]:
            return dict(**primary, source="OpenF1")
        try:
            other = fast_trace(event, lap)
        except (DataNotLoadedError, KeyError, ValueError):
            other = {"car": [], "xy": []}
        if other["car"] and (other["xy"] or not primary["car"]):
            return dict(**other, source="FastF1")
        return dict(**primary, source="OpenF1")
    return dict(**fast_trace(event, lap), source="FastF1")


_session_lock = Lock()


@lru_cache(maxsize=1)
def _telemetry_session(year, number, refresh_slot):
    return f1_session({"year": year, "round": number}, True)


def telemetry_session(year, number):
    # Serialize expensive misses and let late channels replace incomplete loads.
    with _session_lock:
        return _telemetry_session(year, number, int(time.monotonic() // 1800))


def fast_trace(event, lap):
    session = telemetry_session(event["year"], event["round"])
    selected = session.laps[
        (session.laps.Driver == lap["driver"]) & (session.laps.LapNumber == lap["lap"])
    ]
    if selected.empty:
        return {"car": [], "xy": []}
    row = selected.iloc[0]
    duration = scalar(row.LapTime.total_seconds())
    if not duration or abs(duration - lap["duration"]) > 0.15:
        return {"car": [], "xy": []}

    def channel(source):
        data = source.get(str(lap["number"]))
        if data is None:
            return pd.DataFrame()
        subset = data.loc[data.SessionTime.between(row.LapStartTime, row.Time)].copy()
        subset["t"] = (subset.SessionTime - row.LapStartTime).dt.total_seconds()
        return subset.rename(
            columns={
                "X": "x",
                "Y": "y",
                "Speed": "speed",
                "Throttle": "throttle",
                "Brake": "brake",
                "nGear": "n_gear",
                "RPM": "rpm",
                "DRS": "drs",
            }
        )

    return samples(
        channel(session.car_data), channel(session.pos_data), lap["duration"]
    )
