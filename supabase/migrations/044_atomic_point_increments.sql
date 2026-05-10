-- Migration: 044
-- Description: Atomic RPCs for player point increment and team member_count decrement.
--   Fixes race conditions where concurrent requests could lose point updates
--   (visit.py read-then-write) or corrupt member_count (team leave).

-- Atomic player point increment — used by visit/claim to avoid
-- the read-then-write race on total_points/season_points/xp.
CREATE OR REPLACE FUNCTION increment_player_pts(p_player_id UUID, p_pts INT)
RETURNS VOID LANGUAGE sql AS $$
  UPDATE players
  SET total_points  = total_points  + p_pts,
      season_points = season_points + p_pts,
      xp            = xp            + p_pts,
      last_active_at = NOW()
  WHERE id = p_player_id;
$$;

-- Atomic team member_count decrement — used by team leave to avoid
-- the read-then-write race on member_count. Returns the new count
-- so the caller can decide whether to delete the team.
CREATE OR REPLACE FUNCTION decrement_team_member_count(p_team_id UUID)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
  v_new_count INT;
BEGIN
  UPDATE teams
  SET member_count = GREATEST(member_count - 1, 0)
  WHERE id = p_team_id
  RETURNING member_count INTO v_new_count;
  RETURN v_new_count;
END;
$$;
