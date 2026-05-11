-- 057: Fix run_passive_tick() — update column aliases to match migrations 051/054.
--
-- BUG: team_corridor_multipliers() and solo_corridor_multipliers() were renamed
-- in migration 051 from (r_team_id, r_base_id, r_mult) to (team_id, base_id,
-- corridor_size, multiplier). But run_passive_tick() (last defined in 043) still
-- references the old r_* aliases. Result: every hourly passive tick fails with
-- "column r_team_id does not exist" and no passive points are awarded.

CREATE OR REPLACE FUNCTION run_passive_tick()
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
  v_city      RECORD;
  v_team      RECORD;
  v_player    RECORD;
  v_solo      RECORD;
BEGIN
  FOR v_city IN SELECT DISTINCT city_id FROM bases WHERE status = 'approved' LOOP

    DROP TABLE IF EXISTS _tick_team_mults;
    CREATE TEMP TABLE _tick_team_mults AS
      SELECT * FROM team_corridor_multipliers(v_city.city_id);

    -- Team tick: base rate (2 × corridor mult) + consecutive_days (capped 7) × KOTH 2x
    FOR v_team IN
      SELECT m.team_id,
             ROUND(SUM(
               (m.multiplier * 2 + LEAST(bo.consecutive_days, 7))
               * CASE WHEN EXISTS(
                   SELECT 1 FROM koth_bases kb
                   JOIN seasons s ON s.id = kb.season_id AND s.ended_at IS NULL
                   WHERE kb.base_id = m.base_id
                 ) THEN 2 ELSE 1 END
             )) AS pts
      FROM _tick_team_mults m
      JOIN base_ownership bo ON bo.base_id = m.base_id
      GROUP BY m.team_id
    LOOP
      UPDATE teams
      SET total_points  = total_points  + v_team.pts,
          season_points = season_points + v_team.pts
      WHERE id = v_team.team_id;
    END LOOP;

    -- Individual player tick (team bases they personally captured)
    FOR v_player IN
      SELECT bo.captured_by AS player_id,
             ROUND(SUM(
               (m.multiplier * 2 + LEAST(bo.consecutive_days, 7))
               * CASE WHEN EXISTS(
                   SELECT 1 FROM koth_bases kb
                   JOIN seasons s ON s.id = kb.season_id AND s.ended_at IS NULL
                   WHERE kb.base_id = m.base_id
                 ) THEN 2 ELSE 1 END
             )) AS pts
      FROM _tick_team_mults m
      JOIN base_ownership bo ON bo.base_id = m.base_id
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

    -- Solo player tick (no team, corridor-aware)
    FOR v_solo IN
      SELECT s.player_id,
             ROUND(SUM(
               (s.multiplier * 2 + LEAST(bo.consecutive_days, 7))
               * CASE WHEN EXISTS(
                   SELECT 1 FROM koth_bases kb
                   JOIN seasons s2 ON s2.id = kb.season_id AND s2.ended_at IS NULL
                   WHERE kb.base_id = s.base_id
                 ) THEN 2 ELSE 1 END
             )) AS pts
      FROM solo_corridor_multipliers(v_city.city_id) s
      JOIN base_ownership bo ON bo.base_id = s.base_id
      GROUP BY s.player_id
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
