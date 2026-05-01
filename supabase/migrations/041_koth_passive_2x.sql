-- Migration: 041
-- KOTH bases earn 2× passive pts/hr (not just capture multiplier).
-- Makes KOTH bases worth holding — creates real contested hotspots.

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

    -- ── Team tick ────────────────────────────────────────────────────────────
    -- Formula: (corridor_mult × 2 + consecutive_days) × koth_mult
    FOR v_team IN
      SELECT m.r_team_id AS team_id,
             ROUND(SUM(
               (m.r_mult * 2 + bo.consecutive_days)
               * CASE WHEN EXISTS(
                   SELECT 1 FROM koth_bases kb
                   JOIN seasons s ON s.id = kb.season_id AND s.ended_at IS NULL
                   WHERE kb.base_id = m.r_base_id
                 ) THEN 2 ELSE 1 END
             )) AS pts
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
    FOR v_player IN
      SELECT bo.captured_by AS player_id,
             ROUND(SUM(
               (m.r_mult * 2 + bo.consecutive_days)
               * CASE WHEN EXISTS(
                   SELECT 1 FROM koth_bases kb
                   JOIN seasons s ON s.id = kb.season_id AND s.ended_at IS NULL
                   WHERE kb.base_id = m.r_base_id
                 ) THEN 2 ELSE 1 END
             )) AS pts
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
             ROUND(SUM(
               (s.r_mult * 2 + bo.consecutive_days)
               * CASE WHEN EXISTS(
                   SELECT 1 FROM koth_bases kb
                   JOIN seasons s2 ON s2.id = kb.season_id AND s2.ended_at IS NULL
                   WHERE kb.base_id = s.r_base_id
                 ) THEN 2 ELSE 1 END
             )) AS pts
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
