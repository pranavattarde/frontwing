"""Generate or verify the session manifest for telemetry shipped with the AI image."""
import hashlib
import json
from pathlib import Path
import re
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[2]
OUTPUT = ROOT / "backend/database/telemetry-manifest.json"
SUMMARY = OUTPUT.with_name("telemetry-intervals.json")


def counts(samples):
    """Keep counts, not rounded percentages or duplicate raw car channels."""
    if len(samples) < 40 or not all(
        isinstance(p.get("speed"), (float, int)) and 0 <= p["speed"] <= 450
        and isinstance(p.get("throttle"), (float, int)) and 0 <= p["throttle"] <= 100
        and isinstance(p.get("brake"), bool) for p in samples
    ):
        return None
    peak = max(p["speed"] for p in samples)
    if peak:
        return [len(samples), sum(p["throttle"] >= 95 for p in samples),
                sum(p["brake"] for p in samples), peak]


def manifest(intervals=None):
    names = subprocess.check_output(["git", "ls-files", "-z", "ai_services/cache/telemetry/*.json"], cwd=ROOT)
    sessions = {}
    for name in sorted(filter(None, names.decode("utf-8").split("\0"))):
        path = ROOT / name
        match = re.fullmatch(r"(.+?_(?:race|sprint|qualifying|fp[123]))_(.+)_(\d+)", path.stem, re.I)
        if not match:
            raise ValueError("Unrecognized artifact " + path.name)
        session, driver, lap = match.groups()
        data = path.read_bytes().replace(b"\r\n", b"\n")
        samples = json.loads(data)
        if not isinstance(samples, list) or not samples:
            raise ValueError("Empty telemetry artifact " + path.name)
        if intervals is not None and (row := counts(samples)):
            intervals.setdefault(session, {}).setdefault(driver, []).append([int(lap), *row])
        group = sessions.setdefault(session, {"laps": 0, "drivers": set(), "digest": hashlib.sha256()})
        group["laps"] += 1
        group["drivers"].add(driver)
        group["digest"].update(path.name.encode() + b"\0" + hashlib.sha256(data).digest())
    return {key: {"laps": row["laps"], "drivers": sorted(row["drivers"]), "sha256": row["digest"].hexdigest()}
            for key, row in sorted(sessions.items())}


if __name__ == "__main__":
    intervals = {}
    output = json.dumps(manifest(intervals), ensure_ascii=False, indent=2) + "\n"
    for session, drivers in intervals.items():
        for rows in drivers.values():
            # Use the same deterministic sampling order as the database.
            rows.sort(key=lambda row: hashlib.md5(f"{session}:{row[0]}".encode(), usedforsecurity=False).hexdigest())
    summary = json.dumps(intervals, ensure_ascii=False, separators=(",", ":")) + "\n"
    for target, content in ((OUTPUT, output), (SUMMARY, summary)):
        if "--check" in sys.argv:
            if content != target.read_text(encoding="utf-8"):
                raise SystemExit(target.name + " differs from the tracked samples")
        else:
            target.write_text(content, encoding="utf-8", newline="\n")
