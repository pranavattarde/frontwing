"""Clock-aligned full-field playback for classified races, using recorded samples only."""

from collections import defaultdict
from datetime import datetime, timezone
import math

import pandas as pd
from requests import HTTPError, RequestException

from app.core.db import execute_query as query, transaction
from app.services import race_evidence
from app.services.lap_archive import archive, telemetry_session
from app.services.replay_archive import ArchiveBusy, ReplayUnavailable
from app.services.replay_cache import ReplayCache, unpack

CHUNK = 90
PAD = 2
CACHE = ReplayCache()


def _iso(timestamp):
    return datetime.fromtimestamp(timestamp, timezone.utc).isoformat()


def _value(raw, low=None, high=None):
    try:
        n = float(raw)
    except (ValueError, TypeError):
        return None
    if not math.isfinite(n) or (low is not None and n < low) or (high is not None and n > high):
        return None
    return int(n) if n.is_integer() else round(n, 3)


def _channel(rows, positions):
    samples = {}
    for t, v in rows:
        if not math.isfinite(t):
            continue
        if positions:
            fields = [_value(v.get(k)) for k in ("x", "y", "z")]
            if None in fields[:2]:
                continue
        else:
            brake = _value(v.get("brake"), 0, 100)
            fields = [_value(v.get("speed"), 0, 450), _value(v.get("throttle"), 0, 100),
                      int(brake > 0) if brake is not None else None, _value(v.get("n_gear"), -1, 9),
                      _value(v.get("rpm"), 0, 24000), _value(v.get("drs"), 0, 20)]
            if all(n is None for n in fields):
                continue
        stamp = round(t, 3)
        samples[stamp] = [stamp, *fields]
    return sorted(samples.values())


def _break(a, b):
    dt = b[0] - a[0]
    # Allow fix quantisation and moderate jitter. Coordinates are decimetres.
    return dt > 3 or math.hypot(b[1] - a[1], b[2] - a[2]) > 120 + dt * 1550


def _check(xy, car):
    # Remove isolated impossible jumps, never bridge longer signal loss.
    good = []
    for i, p in enumerate(xy):
        if good and _break(good[-1], p):
            # Providers sometimes repeat a stale fix for two adjacent samples.
            # Skip a short burst only when the trace returns to a plausible path.
            if any(q[0] - good[-1][0] <= 1.4 and _break(p, q) and not _break(good[-1], q)
                   for q in xy[i + 1:i + 6]):
                continue
        good.append(p)
    gaps = [[a[0], b[0]] for a, b in zip(good, good[1:]) if _break(a, b)]
    lost = [[a[0], b[0]] for a, b in zip(car, car[1:]) if b[0] - a[0] > 3]
    if len(good) < 2:
        good = []
    quality = {"gaps": gaps, "car_gaps": lost, "rejected": len(xy) - len(good),
               "position_count": len(good), "car_count": len(car)}
    return good, quality


def _open_rows(key, origin, start, end, number=None, positions_only=False):
    params = {"session_key": key, "date>": _iso(origin + start - .001), "date<": _iso(origin + end + .001)}
    if number is not None:
        params["driver_number"] = number
    result = defaultdict(dict)
    # Two time-filtered requests for the field, rather than a per-driver fan-out.
    # Cache the compact result only; avoid growing the HTTP cache by hundreds of MB.
    with archive() as api, api.http.cache_disabled():
        for endpoint, channel in (("location", "xy"), ("car_data", "car")):
            if positions_only and channel == "car":
                break
            try:
                rows = api.rows(endpoint, params)
            except HTTPError as exc:
                if exc.response is not None and exc.response.status_code == 404:
                    continue
                if result:
                    break
                raise
            except (RequestException, ArchiveBusy):
                if result:
                    break
                raise
            grouped = defaultdict(list)
            for row in rows:
                if row.get("driver_number") is None or not row.get("date"):
                    continue
                timestamp = datetime.fromisoformat(row["date"].replace("Z", "+00:00")).timestamp() - origin
                if start - .001 <= timestamp <= end + .001:
                    grouped[int(row["driver_number"])].append((timestamp, row))
            for num, samples in grouped.items():
                result[num][channel] = _channel(samples, channel == "xy")
    return result


def _fast_rows(event, origin, start, end, number=None, positions_only=False, utc=False):
    # FastF1 holds a whole race. Serialize cold loads and share one parsed race
    # with the archive lap reader, not a separate DataFrame per chunk.
    session = telemetry_session(event["year"], event["round"])
    if utc:
        if session.t0_date is None:
            raise ReplayUnavailable("FastF1 session timestamps are not yet available.")
        origin -= pd.to_datetime(session.t0_date, utc=True).timestamp()
    lo = pd.Timedelta(seconds=origin + start)
    hi = pd.Timedelta(seconds=origin + end)
    out = defaultdict(dict)
    rename = {"X": "x", "Y": "y", "Z": "z", "Speed": "speed", "Throttle": "throttle",
              "Brake": "brake", "nGear": "n_gear", "RPM": "rpm", "DRS": "drs"}
    for prop, channel in (("pos_data", "xy"), ("car_data", "car")):
        if positions_only and channel == "car":
            break
        for num, df in getattr(session, prop).items():
            if number is not None and int(num) != number:
                continue
            selected = df.loc[df.SessionTime.between(lo, hi)].copy()
            if selected.empty:
                continue
            times = selected.SessionTime.dt.total_seconds() - origin
            selected = selected.rename(columns=rename)
            fields = selected[[k for k in rename.values() if k in selected]]
            out[int(num)][channel] = _channel(zip(times, fields.to_dict("records")), channel == "xy")
    return out


def _read(index, start, end, number=None, positions_only=False):
    source, data = "OpenF1", {}
    if index["key"]:
        try:
            data = _open_rows(index["key"], index["origin"], start, end, number, positions_only)
        except (RequestException, ArchiveBusy):
            pass
        if any(len(v.get("xy", [])) >= 2 for v in data.values()):
            return source, data
    try:
        data = _fast_rows(index["event"], index["origin"], start, end, number, positions_only, utc=bool(index["key"]))
    except Exception as exc:
        raise ArchiveBusy("Replay positions are temporarily unavailable. Try again shortly.") from exc
    return "FastF1", data


def _centerline(index):
    candidates = [r for r in index["laps"] if r["duration"] and r["end"] is not None
                  and 25 < r["duration"] < 300 and not r.get("in") and not r.get("out")]
    tried = set()
    for row in sorted(candidates, key=lambda r: r["duration"]):
        num = row["number"]
        if num in tried:
            continue
        tried.add(num)
        src, data = _read(index, row["start"], row["end"], num, True)
        xy, quality = _check(data.get(num, {}).get("xy", []), [])
        if (len(xy) > 30 and not quality["gaps"] and xy[0][0] - row["start"] <= 2
                and row["end"] - xy[-1][0] <= 2
                and max(max(p[i] for p in xy) - min(p[i] for p in xy) for i in (1, 2)) > 1000):
            count = min(len(xy), 700)
            return [xy[round(i * (len(xy) - 1) / (count - 1))][1:] for i in range(count)], src
        if len(tried) >= 3:
            break
    raise ReplayUnavailable("No complete position trace is available for the race circuit.")


def _index(session):
    race_evidence.publish(session)
    race = race_evidence.event(session)
    with transaction():
        head = query(
            "SELECT revision, source, checked_at FROM race_evidence WHERE session_id=%s FOR SHARE",
            (session,), fetch=True,
        )[0]
        rows = query(
            """WITH splits AS (
                SELECT d.code, l.lap_number, l.sector_1_ms, l.sector_2_ms, l.sector_3_ms
                FROM laps l JOIN drivers d ON d.id = l.driver_id WHERE l.session_id=%s)
               SELECT e.timing, s.sector_1_ms, s.sector_2_ms, s.sector_3_ms
               FROM lap_evidence e LEFT JOIN splits s ON e.driver=s.code AND e.lap=s.lap_number
               WHERE e.session_id=%s ORDER BY e.lap,e.driver""",
            (session, session), fetch=True,
        )
    # Keep relative clocks for FastF1 and UTC milliseconds for OpenF1 separate.
    records = []
    keys = set()
    for row in rows:
        lap = dict(row["timing"])
        if lap["start"] is None:
            continue
        keys.add(lap.pop("key", None))
        lap["sectors"] = [round(row[f"sector_{s}_ms"] / 1000, 3) if row[f"sector_{s}_ms"] else None for s in (1, 2, 3)]
        records.append(lap)
    if not records or not any(r["end"] is not None for r in records):
        raise ReplayUnavailable("No race timestamps have been published.")
    if len(keys) != 1:
        raise ReplayUnavailable("The timing record contains incompatible clocks.")
    key = keys.pop()
    origin = min(r["start"] for r in records)
    for lap in records:
        for field in ("start", "end"):
            if lap[field] is not None:
                lap[field] = round(lap[field] - origin, 3)
    duration = max(r["end"] for r in records if r["end"] is not None)
    result = dict(session_id=session, revision=head["revision"], checked_at=head["checked_at"].isoformat(),
                  source=head["source"], origin=origin, key=key, laps=records, duration_s=duration, chunk_s=CHUNK,
                  event={"year": race["year"], "round": race["round"]})
    result["centerline"], result["centerline_source"] = _centerline(result)
    return result


def _window(index, i):
    start = i * CHUNK
    end = min(start + CHUNK, index["duration_s"])
    source, rows = _read(index, max(0, start - PAD), min(end + PAD, index["duration_s"]))
    active, roster = set(), {}
    for lap in index["laps"]:
        number = lap["number"]
        roster[number] = lap["driver"]
        finish = lap["end"] if lap["end"] is not None else lap["start"] + CHUNK
        if lap["start"] < end and finish > start:
            active.add(number)
    drivers, unavailable = [], []
    incomplete = False
    for number, code in roster.items():
        signals = rows.get(number, {})
        car = signals.get("car", [])
        xy, quality = _check(signals.get("xy", []), car)
        if not xy and number in active:
            unavailable.append(code)
        if not xy and not car:
            continue
        if number in active and (not car or quality["gaps"] or quality["car_gaps"]):
            incomplete = True
        drivers.append(dict(code=code, number=number, xy=xy, car=car, quality=quality))
    if not any(d["xy"] for d in drivers) and active:
        raise ReplayUnavailable("No recorded positions in this interval.")
    return dict(session_id=index["session_id"], revision=index["revision"], source=source, index=i,
                start=start, end=end, drivers=drivers, unavailable_drivers=unavailable,
                checked_at=datetime.now(timezone.utc).isoformat(), incomplete=incomplete or bool(unavailable))


def replay(session, i=None):
    if i is not None and not 0 <= i <= 600:
        raise LookupError("Invalid replay segment.")
    packed = CACHE.request(f"{session}/manifest", lambda: _index(session), ttl=300)
    if packed is None or i is None:
        return packed
    index = unpack(packed)
    if i * CHUNK >= index["duration_s"]:
        raise LookupError("Replay segment starts after the last recorded lap.")
    key = f"{session}/{index['revision']}/{index['origin']}/{i}"
    return CACHE.request(key, lambda: _window(index, i), ttl=3600)
