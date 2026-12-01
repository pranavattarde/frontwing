CREATE TABLE IF NOT EXISTS race_evidence (
    session_id text PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
    checksum text NOT NULL, revision integer NOT NULL DEFAULT 1,
    source text NOT NULL, report jsonb NOT NULL, checked_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS race_evidence_revisions (
    session_id text NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    revision integer NOT NULL, source text NOT NULL, checksum text NOT NULL,
    recorded_at timestamptz NOT NULL DEFAULT now(), summary jsonb NOT NULL,
    PRIMARY KEY (session_id, revision)
);
CREATE TABLE IF NOT EXISTS lap_evidence (
    session_id text NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    driver text NOT NULL, lap integer NOT NULL, timing jsonb NOT NULL,
    car boolean, position boolean, samples jsonb, trace_source text,
    checked_at timestamptz, last_car_success timestamptz, last_position_success timestamptz,
    retry_at timestamptz, PRIMARY KEY(session_id,driver,lap)
);
CREATE INDEX IF NOT EXISTS lap_evidence_retry ON lap_evidence(retry_at) WHERE retry_at IS NOT NULL;
CREATE TABLE IF NOT EXISTS classification_revisions (
    session_id text NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    revision integer NOT NULL, checksum text NOT NULL, source text NOT NULL,
    recorded_at timestamptz NOT NULL DEFAULT now(), classification jsonb NOT NULL,
    PRIMARY KEY(session_id,revision)
);
