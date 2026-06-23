-- 062: Fix compute_team/player_pts_per_hour column name mismatch.
--
-- Migration 054 renamed team_corridor_multipliers return columns from
-- (r_team_id, r_base_id, r_mult) to (team_id, base_id, corridor_size, multiplier).
-- Same for solo_corridor_multipliers: (r_player_id, r_base_id, r_mult) →
-- (player_id, base_id, corridor_size, multiplier).
--
-- But compute_team_pts_per_hour and compute_player_pts_per_hour still referenced
-- the OLD column names, causing these functions to fail silently (no matching columns).
-- This migration rewrites them to use the correct column names from 054.


-- ── Team pts/hr ──────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION compute_team_pts_per_hour(p_city_id TEXT)
RETURNS TABLE (r_team_id UUID, r_pts_per_hour NUMERIC)
LANGUAGE plpgsql STABLE AS $$
BEGIN
  RETURN QUERY
    SELECT
      m.team_id AS r_team_id,
      ROUND(SUM(
        m.multiplier * 2 + LEAST(bo.consecutive_days, 7)
      )::NUMERIC, 1) AS r_pts_per_hour
    FROM team_corridor_multipliers(p_city_id) m
    JOIN base_ownership bo ON bo.base_id = m.base_id
    GROUP BY m.team_id;
END;
$$;


-- ── Player pts/hr ────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION compute_player_pts_per_hour(p_city_id TEXT)
RETURNS TABLE (r_player_id UUID, r_pts_per_hour NUMERIC)
LANGUAGE plpgsql STABLE AS $$
BEGIN
  -- Team-member players: use team corridor multipliers
  RETURN QUERY
    SELECT
      bo.captured_by AS r_player_id,
      ROUND(SUM(
        m.multiplier * 2 + LEAST(bo.consecutive_days, 7)
      )::NUMERIC, 1) AS r_pts_per_hour
    FROM team_corridor_multipliers(p_city_id) m
    JOIN base_ownership bo ON bo.base_id = m.base_id
    WHERE bo.captured_by IS NOT NULL
    GROUP BY bo.captured_by;

  -- Solo players (no team): use solo corridor multipliers
  RETURN QUERY
    SELECT
      s.player_id AS r_player_id,
      ROUND(SUM(
        s.multiplier * 2 + LEAST(bo.consecutive_days, 7)
      )::NUMERIC, 1) AS r_pts_per_hour
    FROM solo_corridor_multipliers(p_city_id) s
    JOIN base_ownership bo ON bo.base_id = s.base_id
    GROUP BY s.player_id;
END;
$$;


-- ── Global variants (iterate all cities) ─────────────────────────────────────

CREATE OR REPLACE FUNCTION compute_team_pts_per_hour_global()
RETURNS TABLE (r_team_id UUID, r_pts_per_hour NUMERIC)
LANGUAGE plpgsql STABLE AS $$
DECLARE v_city TEXT;
BEGIN
  FOR v_city IN SELECT id FROM cities LOOP
    RETURN QUERY SELECT * FROM compute_team_pts_per_hour(v_city);
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION compute_player_pts_per_hour_global()
RETURNS TABLE (r_player_id UUID, r_pts_per_hour NUMERIC)
LANGUAGE plpgsql STABLE AS $$
DECLARE v_city TEXT;
BEGIN
  FOR v_city IN SELECT id FROM cities LOOP
    RETURN QUERY SELECT * FROM compute_player_pts_per_hour(v_city);
  END LOOP;
END;
$$;
