-- Migration: 008
-- Description: Expose captured_by in bases_near_point RPC and bases_with_owner view
--              so the mobile can determine solo ownership without a team.

DROP FUNCTION IF EXISTS bases_near_point(DOUBLE PRECISION, DOUBLE PRECISION, INT, TEXT);

CREATE OR REPLACE FUNCTION bases_near_point(
  p_lat      DOUBLE PRECISION,
  p_lon      DOUBLE PRECISION,
  p_radius_m INT,
  p_city_id  TEXT
)
RETURNS TABLE (
  id               TEXT,
  name             TEXT,
  type             TEXT,
  city_id          TEXT,
  lat              DOUBLE PRECISION,
  lon              DOUBLE PRECISION,
  team_id          UUID,
  team_name        TEXT,
  team_color       TEXT,
  is_stronghold    BOOLEAN,
  consecutive_days INT,
  lock_expires_at  TIMESTAMPTZ,
  captured_by      UUID
) LANGUAGE sql STABLE AS $$
  SELECT
    b.id, b.name, b.type, b.city_id,
    ST_Y(b.location::GEOMETRY) AS lat,
    ST_X(b.location::GEOMETRY) AS lon,
    bo.team_id,
    t.name AS team_name,
    COALESCE(t.color, p.color) AS team_color,
    bo.is_stronghold,
    bo.consecutive_days,
    bo.lock_expires_at,
    bo.captured_by
  FROM bases b
  LEFT JOIN base_ownership bo ON bo.base_id = b.id
  LEFT JOIN teams t  ON t.id  = bo.team_id
  LEFT JOIN players p ON p.id = bo.captured_by
  WHERE b.status = 'approved'
    AND b.city_id = p_city_id
    AND ST_DWithin(
      b.location,
      ST_MakePoint(p_lon, p_lat)::GEOGRAPHY,
      p_radius_m
    )
  ORDER BY ST_Distance(b.location, ST_MakePoint(p_lon, p_lat)::GEOGRAPHY);
$$;

CREATE OR REPLACE VIEW bases_with_owner AS
SELECT
  b.id,
  b.name,
  b.type,
  b.city_id,
  ST_Y(b.location::GEOMETRY) AS lat,
  ST_X(b.location::GEOMETRY) AS lon,
  bo.team_id,
  t.name  AS team_name,
  COALESCE(t.color, p.color) AS team_color,
  bo.is_stronghold,
  bo.consecutive_days,
  bo.lock_expires_at,
  bo.captured_by
FROM bases b
LEFT JOIN base_ownership bo ON bo.base_id = b.id
LEFT JOIN teams t  ON t.id  = bo.team_id
LEFT JOIN players p ON p.id = bo.captured_by
WHERE b.status = 'approved';
