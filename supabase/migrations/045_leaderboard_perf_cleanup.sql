SET search_path TO public, extensions;

-- Migration: 045
-- Description: Performance + cleanup migration.
--
--   1. Align SQL corridor multiplier tiers with Python (1.25/1.60/2.00)
--      — fixes drift where passive tick awarded less than leaderboard displayed
--   2. Create compute_pts_per_hour() RPC so leaderboard no longer loads all bases
--      into Python memory for O(n²) BFS — uses existing PostGIS spatial index
--   3. Drop unused capture_sessions table (instant capture replaced heartbeat model)
--   4. Add pg_cron job to archive visit_bonuses older than 90 days


-- ─────────────────────────────────────────────────────────────────────────────
-- 1. Fix corridor multiplier tiers: SQL was 1.10/1.20/1.35, Python is 1.25/1.60/2.00
--    Python (corridor.py) is the design source of truth. Align SQL to match.
-- ─────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION corridor_mult(v_size INT)
RETURNS NUMERIC LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN v_size >= 4 THEN 2.00
    WHEN v_size  = 3 THEN 1.60
    WHEN v_size  = 2 THEN 1.25
    ELSE 1.0
  END;
$$;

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
      v_mult := corridor_mult(v_size);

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
      v_mult := corridor_mult(v_size);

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
-- 2. compute_pts_per_hour() — replaces Python O(n²) BFS + all-bases load
--    Returns one row per team with pts_per_hour, for a given city.
--    Uses the spatial-index-backed team_corridor_multipliers.
-- ─────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION compute_team_pts_per_hour(p_city_id TEXT)
RETURNS TABLE (r_team_id UUID, r_pts_per_hour NUMERIC)
LANGUAGE plpgsql STABLE AS $$
BEGIN
  RETURN QUERY
    SELECT
      m.r_team_id,
      ROUND(SUM(
        m.r_mult * 2 + LEAST(bo.consecutive_days, 7)
      )::NUMERIC, 1) AS r_pts_per_hour
    FROM team_corridor_multipliers(p_city_id) m
    JOIN base_ownership bo ON bo.base_id = m.r_base_id
    GROUP BY m.r_team_id;
END;
$$;


CREATE OR REPLACE FUNCTION compute_player_pts_per_hour(p_city_id TEXT)
RETURNS TABLE (r_player_id UUID, r_pts_per_hour NUMERIC)
LANGUAGE plpgsql STABLE AS $$
BEGIN
  -- Team-member players: use team corridor multipliers
  RETURN QUERY
    SELECT
      bo.captured_by AS r_player_id,
      ROUND(SUM(
        m.r_mult * 2 + LEAST(bo.consecutive_days, 7)
      )::NUMERIC, 1) AS r_pts_per_hour
    FROM team_corridor_multipliers(p_city_id) m
    JOIN base_ownership bo ON bo.base_id = m.r_base_id
    WHERE bo.captured_by IS NOT NULL
    GROUP BY bo.captured_by;

  -- Solo players (no team): use solo corridor multipliers
  RETURN QUERY
    SELECT
      s.r_player_id,
      ROUND(SUM(
        s.r_mult * 2 + LEAST(bo.consecutive_days, 7)
      )::NUMERIC, 1) AS r_pts_per_hour
    FROM solo_corridor_multipliers(p_city_id) s
    JOIN base_ownership bo ON bo.base_id = s.r_base_id
    GROUP BY s.r_player_id;
END;
$$;


-- Global variants: iterate all cities
CREATE OR REPLACE FUNCTION compute_team_pts_per_hour_global()
RETURNS TABLE (r_team_id UUID, r_pts_per_hour NUMERIC)
LANGUAGE plpgsql STABLE AS $$
DECLARE
  v_city TEXT;
BEGIN
  FOR v_city IN SELECT DISTINCT city_id FROM bases WHERE status = 'approved' LOOP
    RETURN QUERY SELECT * FROM compute_team_pts_per_hour(v_city);
  END LOOP;
END;
$$;


CREATE OR REPLACE FUNCTION compute_player_pts_per_hour_global()
RETURNS TABLE (r_player_id UUID, r_pts_per_hour NUMERIC)
LANGUAGE plpgsql STABLE AS $$
DECLARE
  v_city TEXT;
BEGIN
  FOR v_city IN SELECT DISTINCT city_id FROM bases WHERE status = 'approved' LOOP
    RETURN QUERY SELECT * FROM compute_player_pts_per_hour(v_city);
  END LOOP;
END;
$$;


-- ─────────────────────────────────────────────────────────────────────────────
-- 3. Drop unused capture_sessions table + its cron job
--    Instant capture (do_capture RPC) replaced the heartbeat model.
--    No backend or mobile code references this table.
-- ─────────────────────────────────────────────────────────────────────────────

-- Unschedule the cron that expires stale capture sessions
SELECT cron.unschedule('expire-captures');
DROP FUNCTION IF EXISTS expire_capture_sessions();
DROP TABLE IF EXISTS capture_sessions;


-- ─────────────────────────────────────────────────────────────────────────────
-- 4. Archive old visit_bonuses rows (older than 90 days)
--    Prevents unbounded table growth. visit_date is the natural partition key.
-- ─────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION archive_old_visit_bonuses()
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
  v_deleted INT;
BEGIN
  DELETE FROM visit_bonuses
  WHERE visit_date < CURRENT_DATE - INTERVAL '90 days';
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted;
END;
$$;

-- Run daily at 03:00 UTC (low-traffic window)
SELECT cron.schedule(
  'archive-visit-bonuses',
  '0 3 * * *',
  'SELECT archive_old_visit_bonuses()'
);
