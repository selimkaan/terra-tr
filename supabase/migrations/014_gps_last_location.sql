-- Migration: 014
-- Description: Add last_lat / last_lon / last_location_at to players
--   so the capture endpoint can compute speed and flag GPS spoofing.

ALTER TABLE players
  ADD COLUMN IF NOT EXISTS last_lat          DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS last_lon          DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS last_location_at  TIMESTAMPTZ;
