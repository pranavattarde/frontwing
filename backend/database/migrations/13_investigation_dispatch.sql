ALTER TABLE investigation_jobs ADD COLUMN IF NOT EXISTS thread_key text,
  ADD COLUMN IF NOT EXISTS prerequisite text, ADD COLUMN IF NOT EXISTS next_run timestamptz DEFAULT now() NOT NULL;
CREATE INDEX IF NOT EXISTS investigation_jobs_thread ON investigation_jobs(user_id,thread_key,created_at);
CREATE TABLE IF NOT EXISTS request_budgets (
  bucket text PRIMARY KEY, hits integer NOT NULL, expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS request_budgets_expiry ON request_budgets(expires_at);
ALTER TABLE hero_content ADD COLUMN IF NOT EXISTS countdown_target timestamptz;
