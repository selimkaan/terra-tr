-- Migration: 026
-- Description: Performance indexes on high-frequency query columns.
--   do_capture() checks captured_at (same-day protection) and fortified_until
--   (fortification check) on every capture attempt. Without indexes these are
--   full scans on base_ownership which will grow with every city added.
--   seasons(city_id, ended_at) is scanned every passive tick per city.
--   players(city_id) is used in leaderboard and passive tick queries.

CREATE INDEX IF NOT EXISTS base_ownership_captured_at_idx
  ON base_ownership (captured_at);

CREATE INDEX IF NOT EXISTS base_ownership_fortified_until_idx
  ON base_ownership (fortified_until)
  WHERE fortified_until IS NOT NULL;

CREATE INDEX IF NOT EXISTS seasons_city_ended_idx
  ON seasons (city_id, ended_at);

CREATE INDEX IF NOT EXISTS players_city_id_idx
  ON players (city_id);
