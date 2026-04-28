-- Migration: 021
-- Description: Holders earn +1 pt/hr per consecutive day held on top of the base rate.
--   Formula per base per hour:
--     ROUND(r_mult * 2) + consecutive_days
--   Example (isolated base):
--     Day 0  → 2 pts/hr
--     Day 3  → 5 pts/hr
--     Day 7  → 9 pts/hr (stronghold)
--   Corridor multiplier applies only to the base rate (2 pts), not the days bonus.

CREATE OR REPLACE FUNCTION run_passive_tick()
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
  v_city      RECORD;
  v_team      RECORD;
  v_player    RECORD;
  v_solo      RECORD;
BEGIN
  FOR v_city IN SELECT DISTINCT city_id FROM bases WHERE status = 'approved' LOOP

    -- Cache team corridor multipliers once per city (BFS is expensive)
    DROP TABLE IF EXISTS _tick_team_mults;
    CREATE TEMP TABLE _tick_team_mults AS
      SELECT * FROM team_corridor_multipliers(v_city.city_id);

    -- ── Team tick ────────────────────────────────────────────────────────────
    -- Base rate (2 × corridor mult) + consecutive_days bonus, summed per team
    FOR v_team IN
      SELECT m.r_team_id AS team_id,
             ROUND(SUM(m.r_mult * 2 + bo.consecutive_days)) AS pts
      FROM _tick_team_mults m
      JOIN base_ownership bo ON bo.base_id = m.r_base_id
      GROUP BY m.r_team_id
    LOOP
      UPDATE teams
      SET total_points  = total_points  + v_team.pts,
          season_points = season_points + v_team.pts
      WHERE id = v_team.team_id;
    END LOOP;

    -- ── Individual player tick (team bases) ──────────────────────────────────
    -- Each player earns for the team bases they personally captured
    FOR v_player IN
      SELECT bo.captured_by AS player_id,
             ROUND(SUM(m.r_mult * 2 + bo.consecutive_days)) AS pts
      FROM _tick_team_mults m
      JOIN base_ownership bo ON bo.base_id = m.r_base_id
      WHERE bo.captured_by IS NOT NULL
      GROUP BY bo.captured_by
    LOOP
      UPDATE players
      SET total_points  = total_points  + v_player.pts,
          season_points = season_points + v_player.pts,
          xp            = xp            + v_player.pts
      WHERE id = v_player.player_id;
    END LOOP;

    DROP TABLE IF EXISTS _tick_team_mults;

    -- ── Solo player tick ─────────────────────────────────────────────────────
    FOR v_solo IN
      SELECT s.r_player_id AS player_id,
             ROUND(SUM(s.r_mult * 2 + bo.consecutive_days)) AS pts
      FROM solo_corridor_multipliers(v_city.city_id) s
      JOIN base_ownership bo ON bo.base_id = s.r_base_id
      GROUP BY s.r_player_id
    LOOP
      UPDATE players
      SET total_points  = total_points  + v_solo.pts,
          season_points = season_points + v_solo.pts,
          xp            = xp            + v_solo.pts
      WHERE id = v_solo.player_id;
    END LOOP;

  END LOOP;
END;
$$;
