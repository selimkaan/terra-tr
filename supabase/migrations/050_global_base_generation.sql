-- 050: Global base generation — regions, base flagging, city-optional base loading.
--
-- Introduces geohash-based regions for on-demand OSM base generation,
-- crowd-sourced base flagging, and removes city_id requirement from base queries.

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. Regions table — tracks which geohash cells have been generated this season
-- ─────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS regions (
  geohash        TEXT NOT NULL,                    -- precision-4 geohash e.g. "9q9j"
  season_id      UUID REFERENCES seasons(id),      -- which season this generation is for
  generated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  base_count     INT NOT NULL DEFAULT 0,
  osm_query_ms   INT,                              -- performance tracking
  status         TEXT NOT NULL DEFAULT 'active'
                   CHECK (status IN ('active', 'failed', 'empty')),
  PRIMARY KEY (geohash, season_id)
);

ALTER TABLE regions ENABLE ROW LEVEL SECURITY;
CREATE POLICY regions_select ON regions FOR SELECT USING (true);


-- ─────────────────────────────────────────────────────────────────────────────
-- 2. Base flags — crowd-sourced reports of bad bases
-- ─────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS base_flags (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  base_id     TEXT NOT NULL REFERENCES bases(id) ON DELETE CASCADE,
  player_id   UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  reason      TEXT NOT NULL CHECK (reason IN (
    'inaccessible', 'private', 'unsafe', 'duplicate', 'wrong_location', 'other'
  )),
  comment     TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reviewed    BOOLEAN NOT NULL DEFAULT FALSE,
  UNIQUE (base_id, player_id)
);

CREATE INDEX idx_base_flags_base ON base_flags(base_id);

ALTER TABLE base_flags ENABLE ROW LEVEL SECURITY;
-- Players can read their own flags
CREATE POLICY base_flags_self_read ON base_flags FOR SELECT
  USING (player_id IN (SELECT id FROM players WHERE auth_id = auth.uid()));


-- ─────────────────────────────────────────────────────────────────────────────
-- 3. Add geohash column to bases for fast region lookups
-- ─────────────────────────────────────────────────────────────────────────────

ALTER TABLE bases ADD COLUMN IF NOT EXISTS geohash4 TEXT;
CREATE INDEX IF NOT EXISTS idx_bases_geohash4 ON bases(geohash4);


-- ─────────────────────────────────────────────────────────────────────────────
-- 4. Expand base types to include footway, path, marketplace
-- ─────────────────────────────────────────────────────────────────────────────

-- Drop and recreate the check constraint to add new types
ALTER TABLE bases DROP CONSTRAINT IF EXISTS bases_type_check;
ALTER TABLE bases ADD CONSTRAINT bases_type_check
  CHECK (type IN ('park', 'garden', 'pedestrian', 'footway', 'path', 'marketplace', 'pitch'));


-- ─────────────────────────────────────────────────────────────────────────────
-- 5. Add flag_count to base_ownership for fast threshold checks
-- ─────────────────────────────────────────────────────────────────────────────

ALTER TABLE base_ownership ADD COLUMN IF NOT EXISTS flag_count INT NOT NULL DEFAULT 0;


-- ─────────────────────────────────────────────────────────────────────────────
-- 6. Make city_id optional on bases (NULLable for globally generated bases)
--    Existing bases keep their city_id. New global bases can have NULL.
-- ─────────────────────────────────────────────────────────────────────────────

ALTER TABLE bases ALTER COLUMN city_id DROP NOT NULL;


-- ─────────────────────────────────────────────────────────────────────────────
-- 7. Update bases_near_point to work without city_id filter
--    New version: takes lat/lon/radius only, returns bases within radius
-- ─────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION bases_near_point_global(
  p_lat       DOUBLE PRECISION,
  p_lon       DOUBLE PRECISION,
  p_radius_m  INT DEFAULT 5000
)
RETURNS TABLE (
  id                   TEXT,
  name                 TEXT,
  type                 TEXT,
  city_id              TEXT,
  lat                  DOUBLE PRECISION,
  lon                  DOUBLE PRECISION,
  team_id              UUID,
  team_name            TEXT,
  team_color           TEXT,
  is_stronghold        BOOLEAN,
  consecutive_days     INT,
  lock_expires_at      TIMESTAMPTZ,
  captured_by          UUID,
  captured_by_username TEXT,
  captured_at          TIMESTAMPTZ,
  capture_bonus_pts    INT,
  bonus_claimed_date   DATE,
  fortified_until      DATE,
  is_ghost             BOOLEAN,
  is_lucky             BOOLEAN,
  is_koth              BOOLEAN,
  has_bounty           BOOLEAN,
  bounty_bonus         INT,
  custom_name          TEXT,
  season_id            UUID
)
LANGUAGE sql STABLE AS $$
  SELECT
    b.id,
    b.name,
    b.type,
    b.city_id,
    ST_Y(b.location::geometry)  AS lat,
    ST_X(b.location::geometry)  AS lon,
    bo.team_id,
    t.name                      AS team_name,
    t.color                     AS team_color,
    COALESCE(bo.is_stronghold, FALSE),
    COALESCE(bo.consecutive_days, 0),
    bo.lock_expires_at,
    bo.captured_by,
    p.username                  AS captured_by_username,
    bo.captured_at,
    COALESCE(bo.capture_bonus_pts, 50),
    bo.bonus_claimed_date,
    bo.fortified_until,
    COALESCE(bo.is_ghost, FALSE),
    EXISTS(
      SELECT 1 FROM lucky_bases lb
      JOIN seasons s ON s.id = lb.season_id AND s.ended_at IS NULL
      WHERE lb.base_id = b.id AND lb.active_date = CURRENT_DATE AND lb.claimed_by IS NULL
    ) AS is_lucky,
    EXISTS(
      SELECT 1 FROM koth_bases kb
      JOIN seasons s ON s.id = kb.season_id AND s.ended_at IS NULL
      WHERE kb.base_id = b.id
    ) AS is_koth,
    COALESCE(bo.capture_bonus_pts, 50) > 50 AS has_bounty,
    GREATEST(COALESCE(bo.capture_bonus_pts, 50) - 50, 0) AS bounty_bonus,
    bo.custom_name,
    bo.season_id
  FROM bases b
  LEFT JOIN base_ownership bo ON bo.base_id = b.id
  LEFT JOIN teams t ON t.id = bo.team_id
  LEFT JOIN players p ON p.id = bo.captured_by
  WHERE b.status = 'approved'
    AND COALESCE(bo.flag_count, 0) < 3
    AND ST_DWithin(
          b.location,
          ST_SetSRID(ST_MakePoint(p_lon, p_lat), 4326)::geography,
          p_radius_m
        )
  ORDER BY ST_Distance(
    b.location,
    ST_SetSRID(ST_MakePoint(p_lon, p_lat), 4326)::geography
  );
$$;


-- ─────────────────────────────────────────────────────────────────────────────
-- 8. Function to check if a region needs generation
-- ─────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION region_needs_generation(
  p_geohash TEXT
)
RETURNS BOOLEAN LANGUAGE sql STABLE AS $$
  SELECT NOT EXISTS(
    SELECT 1 FROM regions r
    JOIN seasons s ON s.id = r.season_id AND s.ended_at IS NULL
    WHERE r.geohash = p_geohash
      AND r.status IN ('active', 'empty')
  );
$$;


-- ─────────────────────────────────────────────────────────────────────────────
-- 9. Update season reset to clear region records
-- ─────────────────────────────────────────────────────────────────────────────

-- Region records are keyed by (geohash, season_id). When a new season starts,
-- no region records exist for the new season_id, so regions will lazily
-- regenerate when players visit. No explicit deletion needed.

-- However, we should clean up very old region records (>3 months) to prevent
-- table bloat:
CREATE OR REPLACE FUNCTION cleanup_old_regions()
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM regions
  WHERE generated_at < NOW() - INTERVAL '90 days';
END;
$$;
