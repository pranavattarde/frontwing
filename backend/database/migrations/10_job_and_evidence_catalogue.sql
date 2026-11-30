CREATE TABLE IF NOT EXISTS investigation_jobs (
  id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  workspace text NOT NULL, request jsonb NOT NULL, state text NOT NULL DEFAULT 'queued',
  attempts integer NOT NULL DEFAULT 0, lease uuid, lease_until timestamptz,
  result jsonb, error text, trace_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS investigation_jobs_pending ON investigation_jobs(state, lease_until, created_at);
CREATE TABLE IF NOT EXISTS telemetry_jobs (
  session_id text PRIMARY KEY, state text NOT NULL DEFAULT 'queued', stage text NOT NULL DEFAULT 'Queued',
  progress_pct integer NOT NULL DEFAULT 0, attempts integer NOT NULL DEFAULT 0,
  required_drivers text[] NOT NULL DEFAULT '{}', lease uuid, lease_until timestamptz, error text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE telemetry_metadata ADD COLUMN IF NOT EXISTS checksum text,
  ADD COLUMN IF NOT EXISTS sample_data jsonb, ADD COLUMN IF NOT EXISTS source text,
  ADD COLUMN IF NOT EXISTS channels text[], ADD COLUMN IF NOT EXISTS captured_at timestamptz;
