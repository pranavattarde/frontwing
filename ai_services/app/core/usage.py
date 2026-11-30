"""Per-investigation provider measurements. Rates are operator-supplied USD per million tokens."""
from contextvars import ContextVar
import json
import math
import os

usage = ContextVar("provider_usage", default=None)


def record_call(metrics):
    run = usage.get()
    if run is None:
        return
    entry = {key: metrics.get(key) for key in ("llm_model", "llm_provider", "prompt_tokens", "completion_tokens", "llm_latency")}
    cost = None
    try:
        rates = json.loads(os.getenv("MODEL_RATES_USD_PER_MILLION", "{}"))[entry["llm_model"]]
        prices = [float(rates["input"]), float(rates["output"])]
        if all(math.isfinite(rate) and rate >= 0 for rate in prices):
            cost = (entry["prompt_tokens"] * prices[0] + entry["completion_tokens"] * prices[1]) / 1_000_000
    except (KeyError, ValueError, TypeError):
        pass
    metrics["estimated_cost"] = cost
    entry["cost_usd"] = cost
    run["calls"].append(entry)


def summary():
    run = usage.get()
    if run is None:
        return None
    amounts = [entry["cost_usd"] for entry in run["calls"]]
    return {**run, "estimated_cost_usd": sum(amounts) if all(amount is not None for amount in amounts) else None}
