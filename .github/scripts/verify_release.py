"""Verify deployed source and archive-edit preflight without changing production data."""
import json
import re
import subprocess
import sys
import time
from pathlib import Path
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "ai_services"))
from app.core.release import source_revision

GATEWAY = "https://frontwing-backend.onrender.com"
AI = "https://pranav722-frontwing-ai-services.hf.space"
ORIGINS = ("https://frontwing.pancred.space", "https://frontwing.pranavattarde.in")


def get(url):
    with urlopen(Request(url, headers={"Cache-Control": "no-cache"}), timeout=12) as response:
        return json.load(response)


def matches(sha, path):
    return bool(sha and re.fullmatch("[0-9a-f]{40}", sha) and
                subprocess.run(["git", "diff", "--quiet", sha, "HEAD", "--", path], cwd=ROOT).returncode == 0)


def verify():
    for origin in ORIGINS:
        if not matches(get(origin + "/release.json").get("release"), "frontend"):
            raise ValueError("Frontend release pending on " + origin)
        # A deep link must serve the React app when a fan opens it in a fresh tab.
        with urlopen(origin + "/ghost-battle/latest/laps?m=1000", timeout=12) as response:
            if b'id="root"' not in response.read():
                raise ValueError("Shared lap route unavailable on " + origin)
        req = Request(GATEWAY + "/api/history/example", method="OPTIONS", headers={
            "Origin": origin, "Access-Control-Request-Method": "PATCH"})
        with urlopen(req, timeout=12) as response:
            if response.headers.get("Access-Control-Allow-Origin") != origin or "PATCH" not in response.headers.get("Access-Control-Allow-Methods", ""):
                raise ValueError("Archive-edit preflight failed for " + origin)
    ready = get(GATEWAY + "/ready")
    if ready.get("status") != "healthy" or not matches(ready.get("release"), "backend"):
        raise ValueError("Gateway release pending")
    artifact_tree = subprocess.check_output(["git", "rev-parse", "HEAD:ai_services/cache/telemetry"], cwd=ROOT, text=True).strip()
    hosted_cache = get("https://huggingface.co/api/spaces/pranav722/frontwing-ai-services/tree/main/cache")
    if not any(entry["path"] == "cache/telemetry" and entry["oid"] == artifact_tree for entry in hosted_cache):
        raise ValueError("AI telemetry bundle revision pending")
    if get(AI + "/ready").get("revision") != source_revision():
        raise ValueError("AI service release pending")


if __name__ == "__main__":
    deadline = time.monotonic() + 900
    while True:
        try:
            verify()
            print("Both domains, gateway and AI service verified")
            break
        except (ValueError, OSError) as error:
            print(str(error), flush=True)
            if time.monotonic() + 20 > deadline:
                raise SystemExit(1)
            time.sleep(20)
