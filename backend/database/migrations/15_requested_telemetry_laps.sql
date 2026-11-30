ALTER TABLE telemetry_jobs ADD COLUMN IF NOT EXISTS required_samples text[] NOT NULL DEFAULT '{}';
