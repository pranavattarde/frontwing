import hashlib
import hmac
import time

from starlette.concurrency import run_in_threadpool
from fastapi import HTTPException, Request
from app.core.db import execute_query


async def require_gateway(request: Request):
    if request.url.path in ("/ready", "/health"):
        return
    stamp = request.headers.get("x-frontwing-time", "")
    supplied = request.headers.get("x-frontwing-signature", "")
    if not stamp.isascii() or not stamp.isdigit() or len(stamp) > 12 or abs(time.time() - int(stamp)) > 60:
        raise HTTPException(status_code=401, detail="Gateway authentication required")
    rows = await run_in_threadpool(execute_query, "SELECT signing_key FROM gateway_identity WHERE singleton", fetch=True)
    target = request.url.path + ("?" + request.url.query if request.url.query else "")
    body_hash = hashlib.sha256(await request.body()).hexdigest()
    message = "\n".join([request.method, target, body_hash, stamp]).encode()
    expected = hmac.new(rows[0]["signing_key"].encode(), message, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected.encode(), supplied.encode()):
        raise HTTPException(status_code=401, detail="Gateway authentication required")
