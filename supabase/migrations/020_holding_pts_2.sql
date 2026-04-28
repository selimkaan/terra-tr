-- Migration: 020
-- Description: Double passive holding points — 2 pts/hr per base (was 1).
--   Visit points remain 1 pt/hr (awarded by POST /v1/visit/claim).
--   Corridor multipliers are unchanged (×1.10 / ×1.20 / ×1.35).
--   Effective rates after this migration:
--     1 isolated base  → 2 pts/hr
--     2 connected      → ROUND(2 × 1.10 × 2) = 4 pts/hr
--     3 connected      → ROUND(3 × 1.20 × 2) = 7 pts/hr
--     4+ connected     → ROUND(4 × 1.35 × 2) = 11 pts/hr (per 4 bases)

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
    FOR v_team IN
      SELECT r_team_id AS team_id, ROUND(SUM(r_mult) * 2) AS pts
      FROM _tick_team_mults
      GROUP BY r_team_id
    LOOP
      UPDATE teams
      SET total_points  = total_points  + v_team.pts,
          season_points = season_points + v_team.pts
      WHERE id = v_team.team_id;
    END LOOP;

    -- ── Individual player tick (team bases) ──────────────────────────────────
    FOR v_player IN
      SELECT bo.captured_by AS player_id, ROUND(SUM(m.r_mult) * 2) AS pts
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
      SELECT r_player_id AS player_id, ROUND(SUM(r_mult) * 2) AS pts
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
