-- 055: Security and integrity fixes from app audit.
--
-- FIX 1: run_season_reset — trophy INSERT was missing season_id (NOT NULL violation).
-- FIX 2: do_capture — compute CURRENT_DATE and capture window inside the RPC,
--         don't trust caller-supplied p_today for security checks.
-- FIX 3: Add passive_point_ticks retention (purge >90 days).
-- FIX 4: Drop generic increment() RPC (SQL injection vector via dynamic column).
-- FIX 5: Add advisory locks to cron functions to prevent overlap double-counting.
-- FIX 6: Add missing indexes on lucky_bases, koth_bases.


-- ─────────────────────────────────────────────────────────────────────────────
-- FIX 1: run_season_reset — include season_id in trophy INSERT
-- ─────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION run_season_reset()
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
  v_city RECORD;
  v_new_season_id UUID;
  v_old_season_id UUID;
BEGIN
  FOR v_city IN SELECT c.id AS city_id FROM cities c LOOP

    -- Get the current (soon-to-be-old) season id
    SELECT id INTO v_old_season_id
    FROM seasons
    WHERE city_id = v_city.city_id AND ended_at IS NULL
    ORDER BY season_num DESC LIMIT 1;

    -- Close current season
    UPDATE seasons
    SET ended_at = NOW()
    WHERE city_id = v_city.city_id AND ended_at IS NULL;

    -- Create new season
    INSERT INTO seasons (city_id, season_num, started_at)
    SELECT v_city.city_id, COALESCE(MAX(season_num), 0) + 1, NOW()
    FROM seasons WHERE city_id = v_city.city_id
    RETURNING id INTO v_new_season_id;

    -- Compute and store season awards before resetting points
    IF v_old_season_id IS NOT NULL THEN
      PERFORM compute_season_awards(v_old_season_id, v_city.city_id);
    END IF;

    -- Award trophies to top team (district champions) — now includes season_id
    IF v_old_season_id IS NOT NULL THEN
      INSERT INTO trophies (season_id, player_id, team_id, type)
      SELECT v_old_season_id, p.id, t.id, 'district_champions'
      FROM teams t
      JOIN players p ON p.team_id = t.id
      WHERE t.city_id = v_city.city_id
        AND t.season_points = (
          SELECT MAX(season_points) FROM teams WHERE city_id = v_city.city_id AND season_points > 0
        )
      ON CONFLICT DO NOTHING;

      -- Award global champions trophies
      INSERT INTO trophies (season_id, player_id, team_id, type)
      SELECT v_old_season_id, p.id, t.id, 'global_champions'
      FROM teams t
      JOIN players p ON p.team_id = t.id
      WHERE t.season_points = (
        SELECT MAX(season_points) FROM teams WHERE season_points > 0
      )
      ON CONFLICT DO NOTHING;
    END IF;

    -- Reset player season points
    UPDATE players SET season_points = 0 WHERE city_id = v_city.city_id;

    -- Reset team season points
    UPDATE teams SET season_points = 0 WHERE city_id = v_city.city_id;

    -- Complete active battles
    UPDATE season_battles
    SET status = 'completed'
    WHERE status = 'active'
      AND season_year = EXTRACT(YEAR FROM NOW())::INT
      AND season_month = EXTRACT(MONTH FROM NOW())::INT;

    -- Reset base ownership for new season
    UPDATE base_ownership
    SET team_id            = NULL,
        captured_by        = NULL,
        captured_at        = NULL,
        lock_expires_at    = NULL,
        consecutive_days   = 0,
        is_stronghold      = FALSE,
        is_ghost           = FALSE,
        capture_bonus_pts  = 50,
        bonus_claimed_date = NULL,
        fortified_until    = NULL,
        custom_name        = NULL,
        custom_name_by     = NULL,
        season_id          = v_new_season_id
    WHERE base_id IN (SELECT id FROM bases WHERE city_id = v_city.city_id);

  END LOOP;
END;
$$;


-- ─────────────────────────────────────────────────────────────────────────────
-- FIX 2: do_capture — compute date and capture window inside the RPC
--   p_today is kept for backward compat but IGNORED for security checks.
--   The RPC now computes the local date and hour using the base's city timezone.
-- ─────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION do_capture(
  p_player_id        UUID,
  p_team_id          UUID,
  p_base_id          TEXT,
  p_lat              DOUBLE PRECISION,
  p_lon              DOUBLE PRECISION,
  p_today            TEXT DEFAULT NULL,   -- ignored for security; kept for backward compat
  p_is_premium       BOOLEAN DEFAULT FALSE,
  p_capture_tokens   INT DEFAULT 0,
  p_capture_radius_m INT DEFAULT 30
)
RETURNS JSON LANGUAGE plpgsql AS $$
DECLARE
  v_base           RECORD;
  v_player         RECORD;
  v_season_id      UUID;
  v_bonus_pts      INT;
  v_bonus_claimed  BOOLEAN;
  v_dist_m         DOUBLE PRECISION;
  v_is_lucky       BOOLEAN := FALSE;
  v_is_koth        BOOLEAN := FALSE;
  v_koth_mult      INT := 1;
  v_bounty         INT := 0;
  v_is_ghost       BOOLEAN := FALSE;
  v_multiplier     INT := 1;
  v_daily_bonus    INT := 0;
  v_local_today    DATE;
  v_local_hour     INT;
  v_city_tz        TEXT;
  CAPTURE_RADIUS_M CONSTANT INT := 30;
  CAPTURE_WINDOW_START CONSTANT INT := 8;
  CAPTURE_WINDOW_END   CONSTANT INT := 20;
  FIRST_CAPTURE_BONUS CONSTANT INT := 25;
  BOUNTY_PER_BASE CONSTANT INT := 15;
BEGIN
  -- Lock player row for authoritative is_premium / capture_tokens
  SELECT is_premium, capture_tokens
  INTO v_player
  FROM players
  WHERE id = p_player_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN json_build_object('error', 'Player not found', 'code', 'not_found');
  END IF;

  -- Self-healing token refresh: if the cron missed midnight, refresh inline.
  -- The player row is already locked (FOR UPDATE), so this is safe.
  -- After refresh, re-read the authoritative token count.
  PERFORM maybe_refresh_tokens(p_player_id, (NOW() AT TIME ZONE COALESCE(
    (SELECT timezone FROM cities WHERE id = (SELECT city_id FROM players WHERE id = p_player_id)),
    'UTC'
  ))::DATE::TEXT);
  SELECT capture_tokens INTO v_player.capture_tokens
  FROM players WHERE id = p_player_id;

  -- Lock base row + compute distance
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

  -- Compute local date and hour from the base's city timezone (server-authoritative)
  SELECT COALESCE(c.timezone, 'UTC') INTO v_city_tz
  FROM cities c WHERE c.id = v_base.b_city_id;
  IF v_city_tz IS NULL THEN v_city_tz := 'UTC'; END IF;

  v_local_today := (NOW() AT TIME ZONE v_city_tz)::DATE;
  v_local_hour  := EXTRACT(HOUR FROM NOW() AT TIME ZONE v_city_tz)::INT;

  -- Capture window check (server-authoritative, not caller-supplied)
  IF v_local_hour < CAPTURE_WINDOW_START OR v_local_hour >= CAPTURE_WINDOW_END THEN
    RETURN json_build_object(
      'error', format('Captures only allowed between %s:00 and %s:00 local time',
                      LPAD(CAPTURE_WINDOW_START::TEXT, 2, '0'),
                      LPAD(CAPTURE_WINDOW_END::TEXT, 2, '0')),
      'code', 'outside_window'
    );
  END IF;

  -- Proximity check
  IF v_base.dist_m > CAPTURE_RADIUS_M THEN
    RETURN json_build_object(
      'error', format('Too far from base (%sm, max %sm)',
                      ROUND(v_base.dist_m::numeric), CAPTURE_RADIUS_M),
      'code', 'too_far'
    );
  END IF;

  IF v_base.captured_by = p_player_id THEN
    RETURN json_build_object('error', 'You already own this base', 'code', 'own_base');
  END IF;

  IF p_team_id IS NOT NULL AND v_base.team_id = p_team_id THEN
    RETURN json_build_object('error', 'Cannot capture your teammate''s base', 'code', 'teammate_base');
  END IF;

  -- KOTH check
  SELECT kb.multiplier INTO v_koth_mult
  FROM koth_bases kb
  JOIN seasons s ON s.id = kb.season_id AND s.ended_at IS NULL
  WHERE kb.base_id = p_base_id;

  v_is_koth := (v_koth_mult IS NOT NULL);

  -- Time protection (uses server-computed v_local_today, not caller-supplied)
  IF v_is_koth THEN
    IF v_base.captured_at IS NOT NULL
       AND v_base.captured_at > NOW() - INTERVAL '1 hour' THEN
      RETURN json_build_object(
        'error', 'This KOTH base was captured less than 1 hour ago',
        'code', 'koth_cooldown'
      );
    END IF;
  ELSE
    IF v_base.captured_at IS NOT NULL
       AND (v_base.captured_at AT TIME ZONE v_city_tz)::DATE = v_local_today THEN
      RETURN json_build_object(
        'error', 'This base was captured today — protected until midnight',
        'code', 'captured_today'
      );
    END IF;
  END IF;

  -- Fortification check (uses server-computed v_local_today)
  IF NOT v_is_koth AND v_base.fortified_until IS NOT NULL
     AND v_base.fortified_until::DATE = v_local_today THEN
    RETURN json_build_object('error', 'This base is fortified — come back tomorrow', 'code', 'fortified');
  END IF;

  v_is_ghost := COALESCE(v_base.is_ghost, FALSE);

  IF NOT v_player.is_premium AND NOT v_is_ghost AND v_player.capture_tokens <= 0 THEN
    RETURN json_build_object('error', 'No capture tokens remaining today', 'code', 'no_tokens');
  END IF;

  IF NOT v_player.is_premium AND NOT v_is_ghost THEN
    UPDATE players SET capture_tokens = capture_tokens - 1 WHERE id = p_player_id;
  END IF;

  -- Bonus calculation (uses server-computed v_local_today)
  v_bonus_claimed := (v_base.bonus_claimed_date IS NOT NULL
                      AND v_base.bonus_claimed_date::DATE = v_local_today);
  v_bonus_pts := CASE
    WHEN v_bonus_claimed THEN 0
    ELSE COALESCE(v_base.capture_bonus_pts, 50) + FIRST_CAPTURE_BONUS
  END;

  IF COALESCE(v_base.is_stronghold, FALSE) THEN
    v_bonus_pts := v_bonus_pts + 20;
  END IF;

  -- Lucky base
  v_is_lucky := EXISTS(
    SELECT 1 FROM lucky_bases
    WHERE base_id = p_base_id AND active_date = v_local_today AND claimed_by IS NULL
  );
  IF v_is_lucky THEN
    v_multiplier := 3;
    UPDATE lucky_bases SET claimed_by = p_player_id
    WHERE base_id = p_base_id AND active_date = v_local_today AND claimed_by IS NULL;
  END IF;

  -- KOTH multiplier overrides lucky
  IF v_is_koth THEN
    v_multiplier := v_koth_mult;
  END IF;

  -- Bounty
  IF v_base.captured_by IS NOT NULL THEN
    SELECT COALESCE((COUNT(*)::INT - 4) * BOUNTY_PER_BASE, 0) INTO v_bounty
    FROM base_ownership
    WHERE captured_by = v_base.captured_by;
    IF v_bounty < 0 THEN v_bounty := 0; END IF;
  END IF;

  v_bonus_pts := v_bonus_pts * v_multiplier + v_bounty;

  -- Daily active bonus (writes its own points — NOT added to v_bonus_pts)
  v_daily_bonus := award_daily_active_bonus(p_player_id, p_team_id, v_local_today);

  SELECT id INTO v_season_id
  FROM seasons
  WHERE city_id = v_base.b_city_id AND ended_at IS NULL
  ORDER BY season_num DESC LIMIT 1;

  -- Award capture points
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

  IF p_team_id IS NOT NULL AND v_bonus_pts > 0 THEN
    UPDATE teams
    SET total_points  = total_points  + v_bonus_pts,
        season_points = season_points + v_bonus_pts
    WHERE id = p_team_id;
  END IF;

  -- Base history
  IF v_base.captured_by IS NOT NULL THEN
    INSERT INTO base_history (base_id, player_id, team_id, action, points, season_id)
    VALUES (p_base_id, v_base.captured_by, v_base.team_id, 'lost', 0, v_season_id);
  END IF;

  -- Transfer ownership (uses server-computed v_local_today)
  UPDATE base_ownership
  SET team_id            = p_team_id,
      captured_by        = p_player_id,
      captured_at        = NOW(),
      lock_expires_at    = NULL,
      consecutive_days   = 0,
      is_stronghold      = FALSE,
      is_ghost           = FALSE,
      season_id          = v_season_id,
      fortified_until    = CASE WHEN v_is_koth THEN NULL ELSE v_local_today END,
      bonus_claimed_date = CASE WHEN NOT v_bonus_claimed THEN v_local_today ELSE bonus_claimed_date END,
      custom_name        = NULL,
      custom_name_by     = NULL
  WHERE base_id = p_base_id;

  INSERT INTO base_history (base_id, player_id, team_id, action, points, season_id)
  VALUES (p_base_id, p_player_id, p_team_id, 'captured', v_bonus_pts, v_season_id);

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
    'prev_team_id',          v_base.team_id,
    'is_lucky',              v_is_lucky,
    'is_koth',               v_is_koth,
    'bounty_bonus',          v_bounty,
    'is_ghost',              v_is_ghost,
    'multiplier',            v_multiplier,
    'daily_bonus',           v_daily_bonus
  );
END;
$$;


-- ─────────────────────────────────────────────────────────────────────────────
-- FIX 3: Passive point ticks retention — purge rows older than 90 days
-- ─────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION purge_old_passive_ticks()
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM passive_point_ticks
  WHERE tick_at < NOW() - INTERVAL '90 days';
END;
$$;

SELECT cron.schedule('purge-passive-ticks', '0 4 * * *', 'SELECT purge_old_passive_ticks()');


-- ─────────────────────────────────────────────────────────────────────────────
-- FIX 4: Drop generic increment() RPC (SQL injection vector)
-- ─────────────────────────────────────────────────────────────────────────────

DROP FUNCTION IF EXISTS increment(UUID, BIGINT, TEXT);


-- ─────────────────────────────────────────────────────────────────────────────
-- FIX 5: Add advisory locks to prevent cron job overlap / double-counting
-- ─────────────────────────────────────────────────────────────────────────────

-- Wrap run_passive_tick with advisory lock
CREATE OR REPLACE FUNCTION run_passive_tick_safe()
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  -- Advisory lock key 1001 — only one passive tick runs at a time
  IF NOT pg_try_advisory_lock(1001) THEN
    RAISE NOTICE 'run_passive_tick already running, skipping';
    RETURN;
  END IF;
  BEGIN
    PERFORM run_passive_tick();
  EXCEPTION WHEN OTHERS THEN
    PERFORM pg_advisory_unlock(1001);
    RAISE;
  END;
  PERFORM pg_advisory_unlock(1001);
END;
$$;

-- Re-schedule passive-tick to use the safe wrapper
SELECT cron.unschedule('passive-tick');
SELECT cron.schedule('passive-tick', '0 * * * *', 'SELECT run_passive_tick_safe()');


-- ─────────────────────────────────────────────────────────────────────────────
-- FIX 6: Missing indexes on lucky_bases and koth_bases for correlated subqueries
-- ─────────────────────────────────────────────────────────────────────────────

CREATE INDEX IF NOT EXISTS idx_lucky_bases_base_date_claimed
  ON lucky_bases (base_id, active_date) WHERE claimed_by IS NULL;

CREATE INDEX IF NOT EXISTS idx_koth_bases_base_season
  ON koth_bases (base_id, season_id);
