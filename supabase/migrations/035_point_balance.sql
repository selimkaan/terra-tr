-- Migration: 035
-- Description: Point balance update.
--
-- Changes:
--   1. do_capture(): first capturer of the day earns capture_bonus_pts + 25 (daily first-capture bonus)
--      capture_bonus_pts stays at default 50, resets to 50 after capture, rises +10/day unclaimed.
--      The +25 is a flat "first capture of the day" reward on top — visible in the UI before capture.
--   2. midnight_bonus_tick() resets to 50 (standard floor, unchanged from original intent)
--   3. do_capture() auto-fortifies the base on capture (fortified_until = p_today)
--   4. team_corridor_multipliers() and solo_corridor_multipliers():
--        2 bases → ×1.25, 3 → ×1.60, 4+ → ×2.00 (no cap)

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. midnight_bonus_tick — resets to 50 (standard floor) after a capture day
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION midnight_bonus_tick()
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
  yesterday DATE := CURRENT_DATE - INTERVAL '1 day';
BEGIN
  -- 1. Reset bonus for bases whose bonus was claimed yesterday (back to standard floor)
  UPDATE base_ownership
  SET capture_bonus_pts = 50
  WHERE bonus_claimed_date = yesterday;

  -- 2. Increment bonus for held bases NOT recaptured yesterday.
  --    Fortification does NOT freeze the rise — it only blocks captures for the day.
  --    Neutral bases (captured_by IS NULL) never rise — the +10 is pressure against a defender,
  --    not inflation of unclaimed territory.
  UPDATE base_ownership
  SET capture_bonus_pts = capture_bonus_pts + 10
  WHERE captured_by IS NOT NULL
    AND (bonus_claimed_date IS NULL OR bonus_claimed_date < yesterday);

  -- 3. Clear daily flags so the new day starts fresh
  UPDATE base_ownership
  SET bonus_claimed_date = NULL,
      fortified_until    = NULL;
END;
$$;


-- ─────────────────────────────────────────────────────────────────────────────
-- 2. do_capture — +25 daily first-capture bonus + auto-fortify on capture
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION do_capture(
  p_player_id        UUID,
  p_team_id          UUID,
  p_base_id          TEXT,
  p_lat              DOUBLE PRECISION,
  p_lon              DOUBLE PRECISION,
  p_today            TEXT,           -- 'YYYY-MM-DD' UTC
  p_is_premium       BOOLEAN,
  p_capture_tokens   INT,
  p_capture_radius_m INT
)
RETURNS JSON LANGUAGE plpgsql AS $$
DECLARE
  v_base              RECORD;
  v_season_id         UUID;
  v_bonus_pts         INT;
  v_bonus_claimed     BOOLEAN;
  v_dist_m            DOUBLE PRECISION;
  FIRST_CAPTURE_BONUS CONSTANT INT := 25;
BEGIN
  -- 1. Load and lock base row + compute distance in one query
  SELECT
    bo.*,
    b.name        AS b_name,
    b.city_id     AS b_city_id,
    ST_Distance(
      b.location::geography,
      ST_SetSRID(ST_MakePoint(p_lon, p_lat), 4326)::geography
    ) AS dist_m
  INTO v_base
  FROM base_ownership bo
  JOIN bases b ON b.id = bo.base_id
  WHERE bo.base_id = p_base_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN json_build_object('error', 'Base not found', 'code', 'not_found');
  END IF;

  -- 2. Proximity check
  IF v_base.dist_m > p_capture_radius_m THEN
    RETURN json_build_object(
      'error', format('Too far from base (%sm, max %sm)',
                      ROUND(v_base.dist_m::numeric), p_capture_radius_m),
      'code', 'too_far'
    );
  END IF;

  -- 3. Cannot capture own base
  IF v_base.captured_by = p_player_id THEN
    RETURN json_build_object('error', 'You already own this base', 'code', 'own_base');
  END IF;

  -- 4. Cannot capture teammate's base
  IF p_team_id IS NOT NULL AND v_base.team_id = p_team_id THEN
    RETURN json_build_object('error', 'Cannot capture your teammate''s base', 'code', 'teammate_base');
  END IF;

  -- 5. Same-day protection (captured today = auto-fortified until midnight)
  IF v_base.captured_at IS NOT NULL
     AND (v_base.captured_at AT TIME ZONE 'UTC')::DATE = p_today::DATE THEN
    RETURN json_build_object(
      'error', 'This base was captured today — it''s protected until midnight',
      'code', 'captured_today'
    );
  END IF;

  -- 6. Fortification check
  IF v_base.fortified_until::DATE = p_today::DATE THEN
    RETURN json_build_object('error', 'This base is fortified — come back tomorrow', 'code', 'fortified');
  END IF;

  -- 7. Token check
  IF NOT p_is_premium AND p_capture_tokens <= 0 THEN
    RETURN json_build_object('error', 'No capture tokens remaining today', 'code', 'no_tokens');
  END IF;

  -- 8. Deduct token (non-premium only)
  IF NOT p_is_premium THEN
    UPDATE players SET capture_tokens = capture_tokens - 1 WHERE id = p_player_id;
  END IF;

  -- 9. Determine capture bonus
  --    First capturer of the day: capture_bonus_pts (50 floor, rises +10/day) + 25 daily bonus
  --    Subsequent captures same day: 0 (just ownership transfer; can't happen post auto-fortify, kept as safety)
  v_bonus_claimed := (v_base.bonus_claimed_date::DATE = p_today::DATE);
  v_bonus_pts     := CASE
    WHEN v_bonus_claimed THEN 0
    ELSE COALESCE(v_base.capture_bonus_pts, 50) + FIRST_CAPTURE_BONUS
  END;

  -- Stronghold bonus: attacker earns extra +20 pts for breaking a stronghold
  IF COALESCE(v_base.is_stronghold, FALSE) THEN
    v_bonus_pts := v_bonus_pts + 20;
  END IF;

  -- 10. Get current season
  SELECT id INTO v_season_id
  FROM seasons
  WHERE city_id = v_base.b_city_id AND ended_at IS NULL
  ORDER BY season_num DESC
  LIMIT 1;

  -- 11. Award pts to player
  UPDATE players
  SET total_points      = total_points      + v_bonus_pts,
      season_points     = season_points     + v_bonus_pts,
      xp                = xp                + v_bonus_pts,
      all_time_captures = all_time_captures + 1,
      last_active_at    = NOW(),
      last_lat          = p_lat,
      last_lon          = p_lon,
      last_location_at  = NOW()
  WHERE id = p_player_id;

  -- 12. Award pts to team (atomic, no SELECT needed)
  IF p_team_id IS NOT NULL AND v_bonus_pts > 0 THEN
    UPDATE teams
    SET total_points  = total_points  + v_bonus_pts,
        season_points = season_points + v_bonus_pts
    WHERE id = p_team_id;
  END IF;

  -- 13. Transfer ownership — auto-fortify the base for today on capture
  UPDATE base_ownership
  SET team_id            = p_team_id,
      captured_by        = p_player_id,
      captured_at        = NOW(),
      lock_expires_at    = NULL,
      consecutive_days   = 0,
      is_stronghold      = FALSE,
      season_id          = v_season_id,
      fortified_until    = p_today::DATE,
      bonus_claimed_date = CASE WHEN NOT v_bonus_claimed THEN p_today::DATE ELSE bonus_claimed_date END
  WHERE base_id = p_base_id;

  -- 14. Log capture event
  INSERT INTO capture_events (
    base_id, attacker_id, attacker_team, defender_team,
    outcome, points_awarded, was_stronghold, started_at, season_id
  ) VALUES (
    p_base_id, p_player_id, p_team_id, v_base.team_id,
    'success', v_bonus_pts, COALESCE(v_base.is_stronghold, FALSE), NOW(), v_season_id
  );

  RETURN json_build_object(
    'outcome',               'success',
    'points_awarded',        v_bonus_pts,
    'bonus_already_claimed', v_bonus_claimed,
    'base_id',               p_base_id,
    'base_name',             v_base.b_name,
    'prev_owner_id',         v_base.captured_by,
    'prev_team_id',          v_base.team_id
  );
END;
$$;


-- ─────────────────────────────────────────────────────────────────────────────
-- 3. Corridor multipliers: ×1.25 / ×1.60 / ×2.00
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
        WHEN v_size >= 4 THEN 2.00
        WHEN v_size  = 3 THEN 1.60
        WHEN v_size  = 2 THEN 1.25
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
        WHEN v_size >= 4 THEN 2.00
        WHEN v_size  = 3 THEN 1.60
        WHEN v_size  = 2 THEN 1.25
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
