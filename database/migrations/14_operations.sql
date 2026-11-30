ALTER TABLE investigation_jobs ADD COLUMN IF NOT EXISTS answer_cached boolean,
    ADD COLUMN IF NOT EXISTS provider_cost_usd numeric;
CREATE OR REPLACE VIEW investigation_job_metrics AS
SELECT workspace, state, answer_cached, count(*) AS job_count,
    percentile_cont(0.95) WITHIN GROUP (ORDER BY extract(epoch FROM updated_at-created_at))
        FILTER (WHERE state IN ('completed','failed')) AS p95_elapsed_seconds,
    max(extract(epoch FROM now()-created_at)) FILTER (WHERE state IN ('queued','running')) AS oldest_pending_seconds,
    avg((attempts>1)::int) AS repeat_dispatch_fraction,
    count(provider_cost_usd) FILTER (WHERE state='completed') AS priced_answers,
    avg(provider_cost_usd) FILTER (WHERE state='completed') AS mean_known_provider_cost_usd
FROM investigation_jobs WHERE created_at>now()-interval '24 hours' GROUP BY workspace,state,answer_cached;
