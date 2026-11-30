"""Stable source fingerprint shared by hosted readiness and the deployment check."""
from functools import lru_cache
from hashlib import sha256
from pathlib import Path


@lru_cache(maxsize=1)
def source_revision():
    root = Path(__file__).resolve().parents[2]
    files = [*root.joinpath("app").rglob("*.py"), *root.joinpath("app").rglob("*.md"), root / "requirements.txt"]
    digest = sha256()
    for path in sorted(files, key=lambda f: f.relative_to(root).as_posix()):
        digest.update(path.relative_to(root).as_posix().encode() + b"\0")
        digest.update(path.read_bytes().replace(b"\r\n", b"\n") + b"\0")
    return digest.hexdigest()
