CREATE TABLE IF NOT EXISTS gateway_identity (
  singleton boolean PRIMARY KEY CHECK(singleton),
  signing_key text NOT NULL DEFAULT encode(gen_random_bytes(32),'hex')
);
INSERT INTO gateway_identity(singleton) VALUES (TRUE) ON CONFLICT DO NOTHING;
