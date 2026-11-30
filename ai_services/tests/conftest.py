import os
import sys
from dotenv import load_dotenv

# Automatically ensure ai_services root is on sys.path
ai_services_root = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if ai_services_root not in sys.path:
    sys.path.insert(0, ai_services_root)

# Load environment variables
env_path = os.path.join(ai_services_root, ".env")
if os.path.exists(env_path):
    load_dotenv(env_path)

import hashlib
import hmac
import time
import pytest
from fastapi.testclient import TestClient


@pytest.fixture()
def gateway_client():
    from app.main import app
    from app.core.db import execute_query
    key = execute_query("SELECT signing_key FROM gateway_identity WHERE singleton", fetch=True)[0]["signing_key"]

    def sign(request):
        stamp = str(int(time.time()))
        body_hash = hashlib.sha256(request.content).hexdigest()
        message = "\n".join([request.method, request.url.raw_path.decode(), body_hash, stamp]).encode()
        request.headers["x-frontwing-time"] = stamp
        request.headers["x-frontwing-signature"] = hmac.new(key.encode(), message, hashlib.sha256).hexdigest()

    client = TestClient(app)
    client.event_hooks["request"].append(sign)
    return client
