-- Migration: 033
-- Add lat/lon to cities for nearest-city detection.
-- Used by the mobile app on first launch to bootstrap the player into the
-- closest active city rather than relying on a hardcoded city_id.

ALTER TABLE cities
  ADD COLUMN IF NOT EXISTS lat DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS lon DOUBLE PRECISION;

-- Seed known city coordinates
UPDATE cities SET lat = 37.4419, lon = -122.1430 WHERE id = 'palo-alto-ca';
