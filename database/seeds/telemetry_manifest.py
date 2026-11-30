"""Generate or verify the session manifest for telemetry shipped with the AI image."""
import hashlib
import json
from pathlib import Path
import re
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[2]
OUTPUT = ROOT / "backend/database/telemetry-manifest.json"


def manifest():
    names = subprocess.check_output(["git", "ls-files", "-z", "ai_services/cache/telemetry/*.json"], cwd=ROOT)
    sessions = {}
    for name in sorted(filter(None, names.decode("utf-8").split("\0"))):
        path = ROOT / name
        match = re.fullmatch(r"(.+?_(?:race|sprint|qualifying|fp[123]))_(.+)_(\d+)", path.stem, re.I)
        if not match:
            raise ValueError("Unrecognized artifact " + path.name)
        session, driver, _ = match.groups()
        data = path.read_bytes().replace(b"\r\n", b"\n")
        samples = json.loads(data)
        if not isinstance(samples, list) or not samples:
            raise ValueError("Empty telemetry artifact " + path.name)
        group = sessions.setdefault(session, {"laps": 0, "drivers": set(), "digest": hashlib.sha256()})
        group["laps"] += 1
        group["drivers"].add(driver)
        group["digest"].update(path.name.encode() + b"\0" + hashlib.sha256(data).digest())
    return {key: {"laps": row["laps"], "drivers": sorted(row["drivers"]), "sha256": row["digest"].hexdigest()}
            for key, row in sorted(sessions.items())}


if __name__ == "__main__":
    output = json.dumps(manifest(), ensure_ascii=False, indent=2) + "\n"
    if "--check" in sys.argv:
        if output != OUTPUT.read_text(encoding="utf-8"):
            raise SystemExit("Telemetry manifest differs from the tracked samples")
    else:
        OUTPUT.write_text(output, encoding="utf-8", newline="\n")
