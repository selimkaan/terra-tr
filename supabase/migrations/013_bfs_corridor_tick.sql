-- Migration: 013
-- Description: Replace count-based corridor bonus with proper spatial BFS.
--   team_corridor_multipliers(city_id)  → per-base multiplier for team-owned bases
--   solo_corridor_multipliers(city_id)  → per-base multiplier for solo-captured bases
--   run_passive_tick()                  → rewritten to use the BFS functions above
--
-- Corridor definition: bases owned by the same team where each base is within
-- 500m of at least one other base in the set (connected component).
-- Bonus tiers: 2 bases → ×1.10, 3 → ×1.20, 4+ → ×1.35

-- ─────────────────────────────────────────────────────────────────────────────
-- BFS: team-owned bases
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION team_corridor_multipliers(p_city_id TEXT)
RETURNS TABLE (r_team_id UUID, r_base_id TEXT, r_mult NUMERIC)
LANGUAGE plpgsql STABLE AS $$
DECLARE
  v_team_id   UUID;
  v_all_ids   TEXT[];
  v_visited   TEXT[];
  v_start     TEXT;
  v_cur       TEXT;
  v_queue     TEXT[];
  v_component TEXT[];
  v_nb        RECORD;
  v_bid       TEXT;
  v_size      INT;
  v_mult      NUMERIC;
BEGIN
  FOR v_team_id IN
    SELECT DISTINCT bo.team_id
    FROM base_ownership bo
    JOIN bases b ON b.id = bo.base_id
    WHERE bo.team_id IS NOT NULL
      AND b.city_id = p_city_id
      AND b.status  = 'approved'
  LOOP
    SELECT ARRAY_AGG(bo.base_id::TEXT) INTO v_all_ids
    FROM base_ownership bo
    JOIN bases b ON b.id = bo.base_id
    WHERE bo.team_id = v_team_id
      AND b.city_id  = p_city_id
      AND b.status   = 'approved';

    v_visited := '{}';

    FOREACH v_start IN ARRAY v_all_ids LOOP
      CONTINUE WHEN v_start = ANY(v_visited);

      v_component := ARRAY[v_start];
      v_queue     := ARRAY[v_start];
      v_visited   := v_visited || v_start;

      WHILE array_length(v_queue, 1) IS NOT NULL LOOP
        v_cur   := v_queue[1];
        v_queue := v_queue[2:];

        FOR v_nb IN
          SELECT bo2.base_id::TEXT AS bid
          FROM base_ownership bo2
          JOIN bases nb ON nb.id = bo2.base_id
          WHERE bo2.team_id  = v_team_id
            AND nb.city_id   = p_city_id
            AND nb.status    = 'approved'
            AND NOT (bo2.base_id::TEXT = ANY(v_visited))
            AND ST_DWithin(
              nb.location,
              (SELECT location FROM bases WHERE id = v_cur),
              500
            )
        LOOP
          v_visited   := v_visited   || v_nb.bid;
          v_component := v_component || v_nb.bid;
          v_queue     := v_queue     || v_nb.bid;
        END LOOP;
      END LOOP;

      v_size := array_length(v_component, 1);
      v_mult := CASE
        WHEN v_size >= 4 THEN 1.35
        WHEN v_size  = 3 THEN 1.20
        WHEN v_size  = 2 THEN 1.10
        ELSE 1.0
      END;

      FOREACH v_bid IN ARRAY v_component LOOP
        r_team_id := v_team_id;
        r_base_id := v_bid;
        r_mult    := v_mult;
        RETURN NEXT;
      END LOOP;
    END LOOP;
  END LOOP;
END;
$$;


-- ─────────────────────────────────────────────────────────────────────────────
-- BFS: solo-captured bases (no team)
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION solo_corridor_multipliers(p_city_id TEXT)
RETURNS TABLE (r_player_id UUID, r_base_id TEXT, r_mult NUMERIC)
LANGUAGE plpgsql STABLE AS $$
DECLARE
  v_player_id UUID;
  v_all_ids   TEXT[];
  v_visited   TEXT[];
  v_start     TEXT;
  v_cur       TEXT;
  v_queue     TEXT[];
  v_component TEXT[];
  v_nb        RECORD;
  v_bid       TEXT;
  v_size      INT;
  v_mult      NUMERIC;
BEGIN
  FOR v_player_id IN
    SELECT DISTINCT bo.captured_by
    FROM base_ownership bo
    JOIN bases b ON b.id = bo.base_id
    WHERE bo.team_id      IS NULL
      AND bo.captured_by  IS NOT NULL
      AND b.city_id = p_city_id
      AND b.status  = 'approved'
  LOOP
    SELECT ARRAY_AGG(bo.base_id::TEXT) INTO v_all_ids
    FROM base_ownership bo
    JOIN bases b ON b.id = bo.base_id
    WHERE bo.team_id     IS NULL
      AND bo.captured_by  = v_player_id
      AND b.city_id       = p_city_id
      AND b.status        = 'approved';

    v_visited := '{}';

    FOREACH v_start IN ARRAY v_all_ids LOOP
      CONTINUE WHEN v_start = ANY(v_visited);

      v_component := ARRAY[v_start];
      v_queue     := ARRAY[v_start];
      v_visited   := v_visited || v_start;

      WHILE array_length(v_queue, 1) IS NOT NULL LOOP
        v_cur   := v_queue[1];
        v_queue := v_queue[2:];

        FOR v_nb IN
          SELECT bo2.base_id::TEXT AS bid
          FROM base_ownership bo2
          JOIN bases nb ON nb.id = bo2.base_id
          WHERE bo2.team_id     IS NULL
            AND bo2.captured_by  = v_player_id
            AND nb.city_id       = p_city_id
            AND nb.status        = 'approved'
            AND NOT (bo2.base_id::TEXT = ANY(v_visited))
            AND ST_DWithin(
              nb.location,
              (SELECT location FROM bases WHERE id = v_cur),
              500
            )
        LOOP
          v_visited   := v_visited   || v_nb.bid;
          v_component := v_component || v_nb.bid;
          v_queue     := v_queue     || v_nb.bid;
        END LOOP;
      END LOOP;

      v_size := array_length(v_component, 1);
      v_mult := CASE
        WHEN v_size >= 4 THEN 1.35
        WHEN v_size  = 3 THEN 1.20
        WHEN v_size  = 2 THEN 1.10
        ELSE 1.0
      END;

      FOREACH v_bid IN ARRAY v_component LOOP
        r_player_id := v_player_id;
        r_base_id   := v_bid;
        r_mult      := v_mult;
        RETURN NEXT;
      END LOOP;
    END LOOP;
  END LOOP;
END;
$$;


-- ─────────────────────────────────────────────────────────────────────────────
-- Rewrite run_passive_tick() to use BFS multipliers
-- Each base contributes 1 pt × its corridor multiplier.
-- Points are summed per owner then rounded.
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION run_passive_tick()
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
  v_city      RECORD;
  v_team      RECORD;
  v_solo      RECORD;
  base_pts    INT;
BEGIN
  FOR v_city IN SELECT DISTINCT city_id FROM bases WHERE status = 'approved' LOOP

    -- ── Team tick (corridor-aware) ───────────────────────────────────────────
    FOR v_team IN
      SELECT r_team_id AS team_id, ROUND(SUM(r_mult)) AS pts
      FROM team_corridor_multipliers(v_city.city_id)
      GROUP BY r_team_id
    LOOP
      UPDATE teams
      SET total_points  = total_points  + v_team.pts,
          season_points = season_points + v_team.pts
      WHERE id = v_team.team_id;
    END LOOP;

    -- ── Solo player tick (corridor-aware) ────────────────────────────────────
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
