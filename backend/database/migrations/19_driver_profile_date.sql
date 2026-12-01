-- An older race can be reconciled after a newer classification has been published.
ALTER TABLE drivers ADD COLUMN IF NOT EXISTS profile_date date;
WITH recent AS (
    SELECT DISTINCT ON (rr.driver_id) rr.driver_id, rr.constructor_id, s.date
    FROM race_results rr JOIN sessions s ON s.id = rr.session_id
    WHERE lower(s.type) = 'race' AND s.date IS NOT NULL
    ORDER BY rr.driver_id, s.date DESC, s.id
)
UPDATE drivers d SET profile_date = r.date, constructor_id = coalesce(r.constructor_id, d.constructor_id)
FROM recent r WHERE r.driver_id = d.id AND d.profile_date IS NULL;
