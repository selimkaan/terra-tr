-- Migration: 017
-- Change corridor connection radius from 500m → 1000m.
-- Recreates team_corridor_multipliers and solo_corridor_multipliers
-- with ST_DWithin threshold updated to 1000.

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
              1000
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
              1000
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
