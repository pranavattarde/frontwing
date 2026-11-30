ALTER TABLE conversations ADD COLUMN IF NOT EXISTS request_id UUID;
CREATE UNIQUE INDEX IF NOT EXISTS conversations_owner_request ON conversations(user_id, request_id);
ALTER TABLE hero_content ADD COLUMN IF NOT EXISTS timing_status TEXT,
    ADD COLUMN IF NOT EXISTS has_telemetry BOOLEAN, ADD COLUMN IF NOT EXISTS track_geometry JSONB,
    ADD COLUMN IF NOT EXISTS last_race_results JSONB;
