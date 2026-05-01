-- Migration: 028
-- Description: Global leaderboard RPCs (no city filter).
--   Used when scope=global on the seasonal leaderboard.
--   Reuses same column shape as the existing near-point RPCs so the
--   Python layer can treat all scopes uniformly.

CREATE OR REPLACE FUNCTION team_leaderboard_global(
  p_limit INT DEFAULT 50
)
RETURNS TABLE (
  id                UUID,
  name              TEXT,
  color             TEXT,
  city_id           TEXT,
  member_count      INT,
  season_points     BIGINT,
  total_points      BIGINT,
  per_capita_points NUMERIC,
  bases_held        BIGINT
) LANGUAGE sql STABLE AS $$
  SELECT
    t.id, t.name, t.color, t.city_id, t.member_count,
    t.season_points, t.total_points,
    ROUND(t.season_points::NUMERIC / GREATEST(t.member_count, 1), 2) AS per_capita_points,
    COUNT(bo.base_id) AS bases_held
  FROM teams t
  LEFT JOIN base_ownership bo ON bo.team_id = t.id
  WHERE t.member_count > 0
  GROUP BY t.id
  ORDER BY t.season_points DESC
  LIMIT p_limit;
$$;


CREATE OR REPLACE FUNCTION player_leaderboard_global(
  p_limit INT DEFAULT 50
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
    t.name  AS team_name,
    t.color AS team_color,
    COUNT(bo.base_id) AS bases_held
  FROM players p
  LEFT JOIN teams t ON t.id = p.team_id
  LEFT JOIN base_ownership bo ON bo.captured_by = p.id
  WHERE p.username IS NOT NULL
  GROUP BY p.id, p.username, p.season_points, p.total_points,
           p.xp, p.team_id, t.name, t.color
  ORDER BY p.season_points DESC
  LIMIT p_limit;
$$;
