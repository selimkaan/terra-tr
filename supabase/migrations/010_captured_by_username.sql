-- Migration: 010
-- Description: Expose captured_by_username and captured_at in bases_near_point.
--   - captured_by_username: show who holds the base
--   - captured_at: used to enforce same-day capture protection (base safe until midnight on day of capture)

DROP FUNCTION IF EXISTS bases_near_point(DOUBLE PRECISION, DOUBLE PRECISION, INT, TEXT);

CREATE OR REPLACE FUNCTION bases_near_point(
  p_lat      DOUBLE PRECISION,
  p_lon      DOUBLE PRECISION,
  p_radius_m INT,
  p_city_id  TEXT
)
RETURNS TABLE (
  id                    TEXT,
  name                  TEXT,
  type                  TEXT,
  city_id               TEXT,
  lat                   DOUBLE PRECISION,
  lon                   DOUBLE PRECISION,
  team_id               UUID,
  team_name             TEXT,
  team_color            TEXT,
  is_stronghold         BOOLEAN,
  consecutive_days      INT,
  lock_expires_at       TIMESTAMPTZ,
  captured_by           UUID,
  captured_by_username  TEXT,
  captured_at           TIMESTAMPTZ,
  capture_bonus_pts     INT,
  bonus_claimed_date    DATE,
  fortified_until       DATE
) LANGUAGE sql STABLE AS $$
  SELECT
    b.id, b.name, b.type, b.city_id,
    ST_Y(b.location::GEOMETRY)        AS lat,
    ST_X(b.location::GEOMETRY)        AS lon,
    bo.team_id,
    t.name                             AS team_name,
    COALESCE(t.color, p.color)         AS team_color,
    bo.is_stronghold,
    bo.consecutive_days,
    bo.lock_expires_at,
    bo.captured_by,
    p.username                         AS captured_by_username,
    bo.captured_at,
    COALESCE(bo.capture_bonus_pts, 50) AS capture_bonus_pts,
    bo.bonus_claimed_date,
    bo.fortified_until
  FROM bases b
  LEFT JOIN base_ownership bo ON bo.base_id = b.id
  LEFT JOIN teams   t ON t.id  = bo.team_id
  LEFT JOIN players p ON p.id  = bo.captured_by
  WHERE b.status    = 'approved'
    AND b.city_id   = p_city_id
    AND ST_DWithin(
      b.location,
      ST_MakePoint(p_lon, p_lat)::GEOGRAPHY,
      p_radius_m
    )
  ORDER BY ST_Distance(b.location, ST_MakePoint(p_lon, p_lat)::GEOGRAPHY);
$$;
