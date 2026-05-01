-- Migration: 024
-- Description: Add increment_team_pts() RPC so the backend can atomically
--   increment team points in one round trip instead of SELECT + UPDATE.
--   Eliminates 1 serial DB call from every capture and fortify path.

CREATE OR REPLACE FUNCTION increment_team_pts(p_team_id UUID, p_pts INT)
RETURNS VOID LANGUAGE sql AS $$
  UPDATE teams
  SET total_points  = total_points  + p_pts,
      season_points = season_points + p_pts
  WHERE id = p_team_id;
$$;
