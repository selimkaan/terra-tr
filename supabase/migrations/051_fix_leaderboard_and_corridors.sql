-- 051: Fix leaderboard visibility + corridor city_id for global bases.
--
-- 1. Remove 30-day last_active_at filter from player_leaderboard_near_point
--    (was hiding bots and inactive-but-scored players).
-- 2. Fix corridor functions to include globally generated bases (city_id IS NULL).

-- ---- 1. Player leaderboard — drop activity filter, keep season_points > 0 ----

DROP FUNCTION IF EXISTS player_leaderboard_near_point(DOUBLE PRECISION, DOUBLE PRECISION, INT, TEXT, INT);

CREATE OR REPLACE FUNCTION player_leaderboard_near_point(
  p_lat      DOUBLE PRECISION,
  p_lon      DOUBLE PRECISION,
  p_radius_m INT,
  p_city_id  TEXT,
  p_limit    INT DEFAULT 20
)
RETURNS TABLE (
  id            UUID,
  username      TEXT,
  season_points BIGINT,
  total_points  BIGINT,
  xp            BIGINT,
  team_id       UUID,
  team_name     TEXT,
  team_color    TEXT,
  bases_held    BIGINT
) LANGUAGE sql STABLE AS $$
  SELECT
    p.id, p.username, p.season_points, p.total_points, p.xp,
    p.team_id,
    t.name  AS team_name,
    t.color AS team_color,
    COUNT(bo.base_id) AS bases_held
  FROM players p
  LEFT JOIN teams t ON t.id = p.team_id
  LEFT JOIN base_ownership bo ON bo.captured_by = p.id
  WHERE p.city_id = p_city_id
    AND p.username IS NOT NULL
    AND p.season_points > 0
  GROUP BY p.id, p.username, p.season_points, p.total_points,
           p.xp, p.team_id, t.name, t.color
  ORDER BY p.season_points DESC
  LIMIT p_limit;
$$;


-- ---- 2. Team corridor multipliers — include global bases (city_id IS NULL) ----

CREATE OR REPLACE FUNCTION team_corridor_multipliers(p_city_id TEXT)
RETURNS TABLE (team_id UUID, base_id TEXT, corridor_size INT, multiplier NUMERIC)
LANGUAGE plpgsql STABLE AS $$
DECLARE
  v_team_id   UUID;
  v_all_ids   TEXT[];
  v_visited   TEXT[];
  v_queue     TEXT[];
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
      AND (b.city_id = p_city_id OR b.city_id IS NULL)
      AND b.status  = 'approved'
  LOOP
    SELECT ARRAY_AGG(bo.base_id::TEXT) INTO v_all_ids
    FROM base_ownership bo
    JOIN bases b ON b.id = bo.base_id
    WHERE bo.team_id = v_team_id
      AND (b.city_id = p_city_id OR b.city_id IS NULL)
      AND b.status   = 'approved';

    v_visited := '{}';
    FOREACH v_bid IN ARRAY v_all_ids LOOP
      IF v_bid = ANY(v_visited) THEN CONTINUE; END IF;
      v_queue   := ARRAY[v_bid];
      v_size    := 0;
      WHILE array_length(v_queue, 1) > 0 LOOP
        v_bid   := v_queue[1];
        v_queue := v_queue[2:];
        IF v_bid = ANY(v_visited) THEN CONTINUE; END IF;
        v_visited := v_visited || v_bid;
        v_size    := v_size + 1;
        FOR v_nb IN
          SELECT bo2.base_id::TEXT AS nb_id
          FROM base_ownership bo2
          JOIN bases b2 ON b2.id = bo2.base_id
          WHERE bo2.team_id = v_team_id
            AND bo2.base_id != v_bid
            AND b2.status = 'approved'
            AND ST_DWithin(
              b2.location,
              (SELECT location FROM bases WHERE id = v_bid),
              1000
            )
        LOOP
          IF NOT (v_nb.nb_id = ANY(v_visited)) THEN
            v_queue := v_queue || v_nb.nb_id;
          END IF;
        END LOOP;
      END LOOP;
      IF v_size >= 2 THEN
        v_mult := CASE
          WHEN v_size >= 5 THEN 1.35
          WHEN v_size  = 4 THEN 1.25
          WHEN v_size  = 3 THEN 1.20
          ELSE 1.10
        END;
        FOREACH v_bid IN ARRAY v_visited[array_length(v_visited,1)-v_size+1:] LOOP
          team_id       := v_team_id;
          base_id       := v_bid;
          corridor_size := v_size;
          multiplier    := v_mult;
          RETURN NEXT;
        END LOOP;
      END IF;
    END LOOP;
  END LOOP;
END;
$$;


-- ---- 3. Solo corridor multipliers — include global bases (city_id IS NULL) ----

CREATE OR REPLACE FUNCTION solo_corridor_multipliers(p_city_id TEXT)
RETURNS TABLE (player_id UUID, base_id TEXT, corridor_size INT, multiplier NUMERIC)
LANGUAGE plpgsql STABLE AS $$
DECLARE
  v_player_id UUID;
  v_all_ids   TEXT[];
  v_visited   TEXT[];
  v_queue     TEXT[];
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
      AND (b.city_id = p_city_id OR b.city_id IS NULL)
      AND b.status  = 'approved'
  LOOP
    SELECT ARRAY_AGG(bo.base_id::TEXT) INTO v_all_ids
    FROM base_ownership bo
    JOIN bases b ON b.id = bo.base_id
    WHERE bo.team_id     IS NULL
      AND bo.captured_by  = v_player_id
      AND (b.city_id = p_city_id OR b.city_id IS NULL)
      AND b.status        = 'approved';

    v_visited := '{}';
    FOREACH v_bid IN ARRAY v_all_ids LOOP
      IF v_bid = ANY(v_visited) THEN CONTINUE; END IF;
      v_queue   := ARRAY[v_bid];
      v_size    := 0;
      WHILE array_length(v_queue, 1) > 0 LOOP
        v_bid   := v_queue[1];
        v_queue := v_queue[2:];
        IF v_bid = ANY(v_visited) THEN CONTINUE; END IF;
        v_visited := v_visited || v_bid;
        v_size    := v_size + 1;
        FOR v_nb IN
          SELECT bo2.base_id::TEXT AS nb_id
          FROM base_ownership bo2
          JOIN bases b2 ON b2.id = bo2.base_id
          WHERE bo2.team_id    IS NULL
            AND bo2.captured_by = v_player_id
            AND bo2.base_id    != v_bid
            AND b2.status       = 'approved'
            AND ST_DWithin(
              b2.location,
              (SELECT location FROM bases WHERE id = v_bid),
              1000
            )
        LOOP
          IF NOT (v_nb.nb_id = ANY(v_visited)) THEN
            v_queue := v_queue || v_nb.nb_id;
          END IF;
        END LOOP;
      END LOOP;
      IF v_size >= 2 THEN
        v_mult := CASE
          WHEN v_size >= 5 THEN 1.35
          WHEN v_size  = 4 THEN 1.25
          WHEN v_size  = 3 THEN 1.20
          ELSE 1.10
        END;
        FOREACH v_bid IN ARRAY v_visited[array_length(v_visited,1)-v_size+1:] LOOP
          player_id     := v_player_id;
          base_id       := v_bid;
          corridor_size := v_size;
          multiplier    := v_mult;
          RETURN NEXT;
        END LOOP;
      END IF;
    END LOOP;
  END LOOP;
END;
$$;
