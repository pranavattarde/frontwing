# Hosting and data freshness

## When PostgreSQL wakes

Use `/health` for recurring container or hosting probes. The gateway also serves `/live`. Use `/ready` for releases and diagnostics. It deliberately checks the PostgreSQL schema. During a cold start with unavailable storage, the gateway reports 503 for database traffic until a request can run migrations successfully. Liveness stays available.

Both queues keep their payloads, leases and retry state in PostgreSQL. Each worker checks for interrupted work once at startup. After a commit, the producer wakes its own worker and publishes an opaque wake signal to peers through Redis when configured. A worker sleeps until the next retry, lease expiry or notification. Keep a worker in each producing process when Redis is unavailable.

The Ghost Battle budget uses an atomic Redis counter with a PostgreSQL fallback. A gateway can carry over counts it has observed if Redis fails. During a failover between multiple replicas, each gateway only knows its own previous Redis responses. Authentication and AI query budgets always use PostgreSQL.

## Publishing race data

The [publisher](../.github/workflows/daily-refresh.yml) checks FastF1's public schedule and the latest Jolpica result on a GitHub runner. Outside race weekends an unchanged tick can skip the application. Changes, missing receipts, failed feed checks and six-hour checkpoints trigger publication. The normal schedule continues through race weekends. The nightly and manual runs reconcile recent rounds and audit historical coverage. Trigger the workflow manually to force a complete check. GitHub scheduling and upstream publication delays can affect delivery times.

Hosted deployments leave `IN_PROCESS_REFRESH` unset. Only set it to `true` on a standalone deployment without the signed publisher. This prevents duplicated editorial and calendar jobs. New results, timing corrections and trace updates invalidate their public caches. Stale responses cannot pass publication verification.

## Saved race results

The website first asks the live gateway. If the public race catalogue, briefing or lap index is unavailable, the browser can fetch a season file from the site's own [public archive](../frontend/public/archive/index.json). The snapshot is labelled with its last covered event. It contains classifications, entries, stints where recorded and lap times up to each driver's recorded distance. It contains no user or account tables. Missing speed, brake or position data stays unavailable. New investigations, private history and simulations require their live services.

To extend the static backup, use a reconciled archive database. With the AI service dependencies installed, set `PYTHONPATH=ai_services` and `DATABASE_URL` in the shell. Run `python .github/scripts/export_public_archive.py` at the repository root. It uses a read-only transaction and the delayed Jolpica CSV for race-day driver numbers. Use `--csv <path>` for a previously verified copy. Review the changed season files and run `node --test frontend/src/lib/publicArchive.test.mjs` before publishing the frontend. Live data continues to update independently.

Race data comes from [Jolpica F1](https://github.com/jolpica/jolpica-f1), [FastF1](https://docs.fastf1.dev/) and [OpenF1](https://openf1.org/). Each saved race identifies its source.

## Monitoring

Check the Neon compute graph for idle gaps between active periods. Compare monthly consumption with elapsed days, allowing extra capacity for race weekends. These measures reduce idle use. They cannot cap visitor-driven compute or guarantee an allowance under arbitrary traffic.

Run `python .github/scripts/compute_budget.py` with `NEON_COMPUTE_SNAPSHOT` set to a current reading from the Neon dashboard. For the nightly publisher, use the repository Actions variable of the same name. Supply only the following fields, replacing the example period and amounts with the project's actual values.

```json
{"start":"2032-02-01T00:00:00Z","end":"2032-03-01T00:00:00Z","as_of":"2032-02-11T00:00:00Z","used":30,"limit":100}
```

The period runs from `start` up to `end`. Both `used` and `limit` are CU-hours for that period. The script projects average use to the period end and reports the remaining daily allowance at `as_of`. It warns at 80% consumption, predicted exhaustion, readings older than 48 hours and invalid periods. Missing data appears as unknown. Update the reading after a race weekend or traffic spike. This is an offline estimate, with no automatic access to provider billing, no connection string and no database wake. It does not track storage or transfer.

The CI check `python .github/scripts/test_compute_budget.py` also counts publication triggers during a simulated day of unchanged public feeds with a cold start and a nightly checkpoint. Actual billable hours depend on provider usage.

Vercel Web Analytics runs only on the two production domains. The page-view filter removes query strings, fragments, race and investigation identifiers, and drops unknown routes and custom events. The two domains share one project. Check page views by hostname separately from CDN requests, which also include asset requests and crawlers.
