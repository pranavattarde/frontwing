"""Report only measured lap samples, keeping absent channels absent."""
import math
import re


def measured_channels(points):
    def samples(key, low, high):
        return [p[key] for p in points if isinstance(p.get(key), (float, int))
                and math.isfinite(p[key]) and low <= p[key] <= high]

    channels = {}
    speed = samples("speed", 0, 450)
    if speed and max(speed) > 0:
        channels["speed"] = f"peak sampled speed {max(speed):g} km/h, sample mean {sum(speed)/len(speed):.1f} km/h"
    throttle = samples("throttle", 0, 100)
    if throttle:
        channels["throttle"] = f"throttle at 95% or higher in {sum(v >= 95 for v in throttle)}/{len(throttle)} samples"
    brakes = samples("brake", 0, 100)
    if brakes:
        channels["brake"] = f"braking in {sum(v > 0 for v in brakes)}/{len(brakes)} samples"
    gears = samples("gear", 1, 8)
    if gears:
        channels["gear"] = f"highest recorded gear {max(gears):g}"
    rpm = samples("rpm", 1, 25000)
    if rpm:
        channels["rpm"] = f"peak engine speed {max(rpm):g} rpm"
    return channels


def channel_summary(question, telemetry, location):
    requested = [key for key, term in (
        ("speed", "speeds?"), ("throttle", "throttle"), ("brake", "brakes?|braking"),
        ("gear", "gears?"), ("rpm", "rpm")
    ) if re.search(r"\b(?:" + term + r")\b", question)]
    parts = []
    complete = True
    for prefix in ("", "comparative_"):
        name = telemetry.get(prefix+"driver") or telemetry.get(prefix+"driver_id")
        if not name:
            continue
        lap = telemetry.get(prefix+"lap_number")
        channels = telemetry.get(prefix+"channels") or {}
        complete &= all(key in channels for key in requested)
        values = [channels.get(key, f"{key} data unavailable") for key in requested]
        parts.append(f"{name} on lap {lap} recorded " + ", ".join(values) + ".")
    if not parts:
        return "No verified driver samples are available.", False
    return location + " ".join(parts), complete
