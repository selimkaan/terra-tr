-- Migration: 012
-- Description: Add bases_held to player_leaderboard_near_point.
-- Counts bases currently owned by each player (via captured_by).

DROP FUNCTION IF EXISTS player_leaderboard_near_point(DOUBLE PRECISION, DOUBLE PRECISION, INT, TEXT, INT);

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
  team_name     TEXT,
  team_color    TEXT,
  bases_held    BIGINT
) LANGUAGE sql STABLE AS $$
  SELECT
    p.id, p.username, p.season_points, p.total_points, p.xp,
    t.name  AS team_name,
    t.color AS team_color,
    COUNT(bo.base_id) AS bases_held
  FROM players p
  LEFT JOIN teams t ON t.id = p.team_id
  LEFT JOIN base_ownership bo ON bo.captured_by = p.id
  WHERE p.city_id = p_city_id
    AND p.username IS NOT NULL
    AND p.last_active_at > NOW() - INTERVAL '30 days'
  GROUP BY p.id, t.name, t.color
  ORDER BY p.season_points DESC
  LIMIT p_limit;
$$;
