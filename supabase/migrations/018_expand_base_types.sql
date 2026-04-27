-- Migration: 018
-- Expand bases.type CHECK constraint to support new base categories
-- added by the OSM auto-generator (gen_bases.py).
--
-- New types:
--   trail    — named hiking/walking paths, trailheads, creek trails
--   transit  — train/tram/ferry stations and outdoor platforms
--   plaza    — named squares, plazas, public gathering points
--   market   — outdoor markets and public market areas

ALTER TABLE bases DROP CONSTRAINT IF EXISTS bases_type_check;

ALTER TABLE bases
  ADD CONSTRAINT bases_type_check
  CHECK (type IN ('park', 'garden', 'pedestrian', 'trail', 'transit', 'plaza', 'market'));
