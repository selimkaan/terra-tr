-- Terra — RPC Functions for Supabase PostGIS queries
-- Migration: 004

-- Bases within radius of a point
CREATE OR REPLACE FUNCTION bases_near_point(
  p_lat      DOUBLE PRECISION,
  p_lon      DOUBLE PRECISION,
  p_radius_m INT,
  p_city_id  TEXT
)
RETURNS TABLE (
  id              TEXT,
  name            TEXT,
  type            TEXT,
  city_id         TEXT,
  lat             DOUBLE PRECISION,
  lon             DOUBLE PRECISION,
  team_id         UUID,
  team_name       TEXT,
  team_color      TEXT,
  is_stronghold   BOOLEAN,
  consecutive_days INT,
  lock_expires_at TIMESTAMPTZ
) LANGUAGE sql STABLE AS $$
  SELECT
    b.id, b.name, b.type, b.city_id,
    ST_Y(b.location::GEOMETRY) AS lat,
    ST_X(b.location::GEOMETRY) AS lon,
    bo.team_id,
    t.name AS team_name,
    t.color AS team_color,
    bo.is_stronghold,
    bo.consecutive_days,
    bo.lock_expires_at
  FROM bases b
  LEFT JOIN base_ownership bo ON bo.base_id = b.id
  LEFT JOIN teams t ON t.id = bo.team_id
  WHERE b.status = 'approved'
    AND b.city_id = p_city_id
    AND ST_DWithin(
      b.location,
      ST_MakePoint(p_lon, p_lat)::GEOGRAPHY,
      p_radius_m
    )
  ORDER BY ST_Distance(b.location, ST_MakePoint(p_lon, p_lat)::GEOGRAPHY);
$$;

-- Team leaderboard within radius of a point
CREATE OR REPLACE FUNCTION team_leaderboard_near_point(
  p_lat      DOUBLE PRECISION,
  p_lon      DOUBLE PRECISION,
  p_radius_m INT,
  p_city_id  TEXT,
  p_limit    INT DEFAULT 20
)
RETURNS TABLE (
  id              UUID,
  name            TEXT,
  color           TEXT,
  city_id         TEXT,
  member_count    INT,
  season_points   BIGINT,
  total_points    BIGINT,
  per_capita_points NUMERIC,
  bases_held      BIGINT
) LANGUAGE sql STABLE AS $$
  SELECT
    t.id, t.name, t.color, t.city_id, t.member_count,
    t.season_points, t.total_points,
    ROUND(t.season_points::NUMERIC / GREATEST(t.member_count, 1), 2) AS per_capita_points,
    COUNT(bo.base_id) AS bases_held
  FROM teams t
  LEFT JOIN base_ownership bo ON bo.team_id = t.id
  LEFT JOIN bases b ON b.id = bo.base_id
    AND ST_DWithin(
      b.location,
      ST_MakePoint(p_lon, p_lat)::GEOGRAPHY,
      p_radius_m
    )
  WHERE t.city_id = p_city_id
    AND t.member_count > 0
  GROUP BY t.id
  ORDER BY t.season_points DESC
  LIMIT p_limit;
$$;

-- Player leaderboard — all named players in the city, ordered by season points
CREATE OR REPLACE FUNCTION player_leaderboard_near_point(
  p_lat      DOUBLE PRECISION,
  p_lon      DOUBLE PRECISION,
  p_radius_m INT,
  p_city_id  TEXT,
  p_limit    INT DEFAULT 20
)
RETURNS TABLE (
  id            UUID,
  username      TEXT,
  season_points BIGINT,
  total_points  BIGINT,
  xp            BIGINT,
  team_id       UUID,
  team_name     TEXT,
  team_color    TEXT,
  bases_held    BIGINT
) LANGUAGE sql STABLE AS $$
  SELECT
    p.id, p.username, p.season_points, p.total_points, p.xp,
    p.team_id,
    t.name AS team_name, t.color AS team_color,
    COUNT(bo.base_id) AS bases_held
  FROM players p
  LEFT JOIN teams t ON t.id = p.team_id
  LEFT JOIN base_ownership bo ON bo.captured_by = p.id
  WHERE p.city_id = p_city_id
    AND p.username IS NOT NULL
  GROUP BY p.id, p.username, p.season_points, p.total_points, p.xp, p.team_id, t.name, t.color
  ORDER BY p.season_points DESC
  LIMIT p_limit;
$$;

-- Increment helper (used in capture/visit award logic)
CREATE OR REPLACE FUNCTION increment(row_id UUID, amount BIGINT, col TEXT)
RETURNS BIGINT LANGUAGE plpgsql AS $$
DECLARE
  result BIGINT;
BEGIN
  EXECUTE format('UPDATE players SET %I = %I + $1 WHERE id = $2 RETURNING %I', col, col, col)
  USING amount, row_id
  INTO result;
  RETURN result;
END;
$$;
