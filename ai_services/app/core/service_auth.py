import hashlib
import hmac
import time
from contextvars import ContextVar
from uuid import UUID, uuid4
from app.core.usage import usage

from starlette.concurrency import run_in_threadpool
from fastapi import HTTPException, Request
from app.core.db import execute_query


_deadline = ContextVar("investigation_deadline", default=None)


def remaining_timeout(seconds):
    deadline = _deadline.get()
    remaining = min(seconds, deadline - time.time()) if deadline is not None else seconds
    if remaining <= 0:
        raise TimeoutError("Investigation deadline reached")
    return remaining


async def require_gateway(request: Request):
    if request.url.path in ("/ready", "/health"):
        yield
        return
    stamp = request.headers.get("x-frontwing-time", "")
    supplied = request.headers.get("x-frontwing-signature", "")
    if not stamp.isascii() or not stamp.isdigit() or len(stamp) > 12 or abs(time.time() - int(stamp)) > 60:
        raise HTTPException(status_code=401, detail="Gateway authentication required")
    rows = await run_in_threadpool(execute_query, "SELECT signing_key FROM gateway_identity WHERE singleton", fetch=True)
    # Sign the same escaped path bytes the HTTP gateway sends, including accented race names.
    target = request.scope["raw_path"].decode("ascii") + ("?" + request.url.query if request.url.query else "")
    body_hash = hashlib.sha256(await request.body()).hexdigest()
    message = "\n".join([request.method, target, body_hash, stamp]).encode()
    expected = hmac.new(rows[0]["signing_key"].encode(), message, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected.encode(), supplied.encode()):
        raise HTTPException(status_code=401, detail="Gateway authentication required")
    if request.url.path not in ("/engineer/query", "/strategy/query"):
        yield
        return
    try:
        deadline = min(float(request.headers.get("x-frontwing-deadline", int(stamp) + 120)), int(stamp) + 120)
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid deadline")
    if deadline <= time.time():
        raise HTTPException(status_code=408, detail="Investigation deadline reached")
    try:
        trace = str(UUID(request.headers.get("x-request-id", "")))
    except ValueError:
        trace = str(uuid4())
    measurements = usage.set({"trace_id": trace, "calls": [], "model_cache_hits": 0})
    token = _deadline.set(deadline)
    try:
        yield
    finally:
        _deadline.reset(token)
        usage.reset(measurements)
