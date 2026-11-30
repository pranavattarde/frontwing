CREATE TABLE IF NOT EXISTS published_race_sync (
    season integer NOT NULL,
    round integer NOT NULL,
    session_id text NOT NULL REFERENCES sessions(id),
    checksum text NOT NULL,
    source text NOT NULL,
    checked_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (season, round)
);
