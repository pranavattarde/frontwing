CREATE TABLE IF NOT EXISTS published_race_replays (
    session_id text PRIMARY KEY REFERENCES sessions(id),
    driver_codes text[] NOT NULL,
    payload jsonb NOT NULL,
    checked_at timestamptz NOT NULL DEFAULT now()
);
