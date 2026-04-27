-- Migration: 016
-- Fix: passive tick was crediting team points only, not individual player points.
-- Individual team members now receive season_points + total_points + xp for the
-- bases they personally captured, using the same corridor multiplier as the team.
-- This mirrors the capture route where both player AND team earn on every action.
--
-- Also eliminates the duplicate BFS call (team_corridor_multipliers was called
-- once for teams and would have been called again for players). Now called once
-- per city into a temp table, reused for both updates.

CREATE OR REPLACE FUNCTION run_passive_tick()
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
  v_city      RECORD;
  v_team      RECORD;
  v_player    RECORD;
  v_solo      RECORD;
BEGIN
  FOR v_city IN SELECT DISTINCT city_id FROM bases WHERE status = 'approved' LOOP

    -- Cache team corridor multipliers for this city once (BFS is expensive)
    DROP TABLE IF EXISTS _tick_team_mults;
    CREATE TEMP TABLE _tick_team_mults AS
      SELECT * FROM team_corridor_multipliers(v_city.city_id);

    -- ── Team tick ────────────────────────────────────────────────────────────
    -- Award total corridor pts to the team (sum of all team-held bases × mult)
    FOR v_team IN
      SELECT r_team_id AS team_id, ROUND(SUM(r_mult)) AS pts
      FROM _tick_team_mults
      GROUP BY r_team_id
    LOOP
      UPDATE teams
      SET total_points  = total_points  + v_team.pts,
          season_points = season_points + v_team.pts
      WHERE id = v_team.team_id;
    END LOOP;

    -- ── Individual player tick (team bases) ──────────────────────────────────
    -- Each player earns pts for the team bases THEY personally captured.
    -- Mirrors the capture route: player and team both earn on the same event.
    FOR v_player IN
      SELECT bo.captured_by AS player_id, ROUND(SUM(m.r_mult)) AS pts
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
    -- Solo players (no team) earn for their own captured bases
    FOR v_solo IN
      SELECT r_player_id AS player_id, ROUND(SUM(r_mult)) AS pts
      FROM solo_corridor_multipliers(v_city.city_id)
      GROUP BY r_player_id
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
