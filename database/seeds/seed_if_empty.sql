-- Compose only. Existing volumes retain their recorded sessions and accounts.
SELECT NOT EXISTS(SELECT FROM constructors) AND NOT EXISTS(SELECT FROM races)
   AND NOT EXISTS(SELECT FROM circuits) AND NOT EXISTS(SELECT FROM drivers)
   AND NOT EXISTS(SELECT FROM users) AS empty_installation \gset
\if :empty_installation
\ir race_fixture.sql
\endif
