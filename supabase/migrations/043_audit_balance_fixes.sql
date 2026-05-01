SET search_path TO public, extensions;

-- Migration: 043
-- Audit balance fixes — all bug fixes and balance changes from game-mechanics-audit.md
--
-- Bug 1: KOTH 2x display (UI-only, no DB change)
-- Bug 2: Lucky/KOTH mutually exclusive — update pick_lucky_bases
-- Bug 3 + Q4: Solo strongholds — update update_strongholds
-- Bug 4: Lucky base cron city-aware
-- Bug 7: Read KOTH multiplier from column in do_capture
-- Bug 8: Midnight race fix — only clear yesterday's fortified_until
-- Q1: Cap consecutive_days at 7 in passive tick
-- Q2: KOTH 1-hour recapture cooldown
-- Q3: Reduce bounty (15 pts per base above 4 instead of 25)
-- Q5: Daily active bonus on captures too (unify)
-- Q6: Visit income 3 pts/hr
-- Q7: Premium = 20 tokens/day
-- Q8: Token refresh city-local midnight


-- ─────────────────────────────────────────────────────────────────────────────
-- Bug 2: Lucky/KOTH mutually exclusive — don't pick KOTH bases as lucky
-- ─────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION pick_lucky_bases() RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  r RECORD;
  v_base_id TEXT;
  v_season_id UUID;
BEGIN
  FOR r IN SELECT id FROM cities LOOP
    -- Get current season for this city
    SELECT s.id INTO v_season_id
    FROM seasons s WHERE s.city_id = r.id AND s.ended_at IS NULL
    ORDER BY s.season_num DESC LIMIT 1;

    -- Pick a random neutral (uncaptured) base that is NOT a KOTH base
    SELECT bo.base_id INTO v_base_id
    FROM base_ownership bo
    JOIN bases b ON b.id = bo.base_id
    WHERE b.city_id = r.id
      AND b.status = 'approved'
      AND bo.captured_by IS NULL
      AND NOT EXISTS (
        SELECT 1 FROM koth_bases kb
        WHERE kb.base_id = bo.base_id AND kb.season_id = v_season_id
      )
    ORDER BY RANDOM()
    LIMIT 1;

    -- Fallback: any non-KOTH base
    IF v_base_id IS NULL THEN
      SELECT bo.base_id INTO v_base_id
      FROM base_ownership bo
      JOIN bases b ON b.id = bo.base_id
      WHERE b.city_id = r.id
        AND b.status = 'approved'
        AND NOT EXISTS (
          SELECT 1 FROM koth_bases kb
          WHERE kb.base_id = bo.base_id AND kb.season_id = v_season_id
        )
      ORDER BY RANDOM()
      LIMIT 1;
    END IF;

    IF v_base_id IS NOT NULL THEN
      INSERT INTO lucky_bases (city_id, base_id, active_date)
      VALUES (r.id, v_base_id, CURRENT_DATE)
      ON CONFLICT (city_id, active_date) DO NOTHING;
    END IF;
  END LOOP;
END;
$$;

-- Bug 4: Reschedule lucky base cron to run hourly (city-aware local 08:00)
SELECT cron.unschedule('pick-lucky-bases');

CREATE OR REPLACE FUNCTION pick_lucky_bases_cityaware() RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  v_city RECORD;
BEGIN
  FOR v_city IN
    SELECT id, timezone FROM cities
    WHERE EXTRACT(HOUR FROM NOW() AT TIME ZONE timezone) = 8
      AND EXTRACT(MINUTE FROM NOW() AT TIME ZONE timezone) < 5
  LOOP
    PERFORM pick_lucky_bases_for_city(v_city.id);
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION pick_lucky_bases_for_city(p_city_id TEXT) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  v_base_id TEXT;
  v_season_id UUID;
  v_today DATE := (NOW() AT TIME ZONE (SELECT timezone FROM cities WHERE id = p_city_id))::DATE;
BEGIN
  SELECT s.id INTO v_season_id
  FROM seasons s WHERE s.city_id = p_city_id AND s.ended_at IS NULL
  ORDER BY s.season_num DESC LIMIT 1;

  SELECT bo.base_id INTO v_base_id
  FROM base_ownership bo
  JOIN bases b ON b.id = bo.base_id
  WHERE b.city_id = p_city_id
    AND b.status = 'approved'
    AND bo.captured_by IS NULL
    AND NOT EXISTS (
      SELECT 1 FROM koth_bases kb
      WHERE kb.base_id = bo.base_id AND kb.season_id = v_season_id
    )
  ORDER BY RANDOM()
  LIMIT 1;

  IF v_base_id IS NULL THEN
    SELECT bo.base_id INTO v_base_id
    FROM base_ownership bo
    JOIN bases b ON b.id = bo.base_id
    WHERE b.city_id = p_city_id
      AND b.status = 'approved'
      AND NOT EXISTS (
        SELECT 1 FROM koth_bases kb
        WHERE kb.base_id = bo.base_id AND kb.season_id = v_season_id
      )
    ORDER BY RANDOM()
    LIMIT 1;
  END IF;

  IF v_base_id IS NOT NULL THEN
    INSERT INTO lucky_bases (city_id, base_id, active_date)
    VALUES (p_city_id, v_base_id, v_today)
    ON CONFLICT (city_id, active_date) DO NOTHING;
  END IF;
END;
$$;

SELECT cron.schedule('pick-lucky-bases', '0 * * * *', 'SELECT pick_lucky_bases_cityaware()');


-- ─────────────────────────────────────────────────────────────────────────────
-- Bug 3 + Q4: Solo strongholds — increment consecutive_days for ALL owned bases
-- ─────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION update_strongholds()
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
  v_city RECORD;
  v_base RECORD;
BEGIN
  FOR v_city IN
    SELECT id, timezone FROM cities
    WHERE EXTRACT(HOUR FROM NOW() AT TIME ZONE timezone) = 0
  LOOP
    -- Increment consecutive_days for ALL held bases (team AND solo)
    UPDATE base_ownership bo
    SET consecutive_days = consecutive_days + 1
    FROM bases b
    WHERE bo.base_id = b.id
      AND b.city_id = v_city.id
      AND bo.captured_by IS NOT NULL;

    -- Promote to stronghold at day 7 + insert notification
    FOR v_base IN
      SELECT bo.base_id, bo.captured_by, b.name AS base_name, bo.team_id
      FROM base_ownership bo
      JOIN bases b ON b.id = bo.base_id
      WHERE b.city_id = v_city.id
        AND bo.consecutive_days >= 7
        AND bo.is_stronghold = FALSE
        AND bo.captured_by IS NOT NULL
    LOOP
      UPDATE base_ownership
      SET is_stronghold = TRUE
      WHERE base_id = v_base.base_id;

      -- Notify the owner
      INSERT INTO notifications (player_id, type, title, body, data)
      VALUES (
        v_base.captured_by,
        'general',
        'Stronghold Achieved!',
        v_base.base_name || ' is now a Stronghold!',
        jsonb_build_object('base_id', v_base.base_id, 'base_name', v_base.base_name)
      );

      -- If team-owned, notify teammates too
      IF v_base.team_id IS NOT NULL THEN
        INSERT INTO notifications (player_id, type, title, body, data)
        SELECT p.id, 'general', 'Team Stronghold!',
               v_base.base_name || ' is now a team Stronghold!',
               jsonb_build_object('base_id', v_base.base_id, 'base_name', v_base.base_name)
        FROM players p
        WHERE p.team_id = v_base.team_id
          AND p.id != v_base.captured_by;
      END IF;
    END LOOP;
  END LOOP;
END;
$$;


-- ─────────────────────────────────────────────────────────────────────────────
-- Bug 8: Midnight race fix — only clear YESTERDAY's fortified_until
-- ─────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION midnight_bonus_tick()
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
  v_city RECORD;
  v_yesterday DATE;
  v_today DATE;
BEGIN
  FOR v_city IN
    SELECT id, timezone FROM cities
    WHERE EXTRACT(HOUR FROM NOW() AT TIME ZONE timezone) = 0
  LOOP
    v_today := (NOW() AT TIME ZONE v_city.timezone)::DATE;
    v_yesterday := v_today - INTERVAL '1 day';

    -- Reset bonus for bases whose bonus was claimed yesterday
    UPDATE base_ownership bo
    SET capture_bonus_pts = 50
    FROM bases b
    WHERE bo.base_id = b.id AND b.city_id = v_city.id
      AND bo.bonus_claimed_date = v_yesterday;

    -- Increment bonus for held bases NOT recaptured yesterday
    UPDATE base_ownership bo
    SET capture_bonus_pts = capture_bonus_pts + 10
    FROM bases b
    WHERE bo.base_id = b.id AND b.city_id = v_city.id
      AND bo.captured_by IS NOT NULL
      AND (bo.bonus_claimed_date IS NULL OR bo.bonus_claimed_date < v_yesterday);

    -- Clear only yesterday's flags (not today's)
    UPDATE base_ownership bo
    SET bonus_claimed_date = NULL,
        fortified_until = NULL
    FROM bases b
    WHERE bo.base_id = b.id AND b.city_id = v_city.id
      AND (bo.fortified_until IS NOT NULL AND bo.fortified_until < v_today);
  END LOOP;
END;
$$;


-- ─────────────────────────────────────────────────────────────────────────────
-- Q1: Cap consecutive_days at 7 in passive tick
-- Q2: KOTH 1-hour recapture cooldown (add captured_at check in do_capture)
-- Bug 7: Read KOTH multiplier from column
-- Q3: Reduce bounty to 15 pts per base above 4
-- Q5: Daily active bonus on captures too
-- ─────────────────────────────────────────────────────────────────────────────

-- Passive tick with consecutive_days capped at 7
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

    FOR v_team IN
      SELECT m.r_team_id AS team_id,
             ROUND(SUM(
               (m.r_mult * 2 + LEAST(bo.consecutive_days, 7))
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

    FOR v_player IN
      SELECT bo.captured_by AS player_id,
             ROUND(SUM(
               (m.r_mult * 2 + LEAST(bo.consecutive_days, 7))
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

    FOR v_solo IN
      SELECT s.r_player_id AS player_id,
             ROUND(SUM(
               (s.r_mult * 2 + LEAST(bo.consecutive_days, 7))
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


-- ─────────────────────────────────────────────────────────────────────────────
-- Updated do_capture:
--   Bug 7: read koth_bases.multiplier column
--   Q2: KOTH 1-hour cooldown (captured_at within 1 hour = blocked)
--   Q3: Bounty reduced to 15 per base above 4
--   Q5: Call award_daily_active_bonus inside RPC
-- ─────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION do_capture(
  p_player_id        UUID,
  p_team_id          UUID,
  p_base_id          TEXT,
  p_lat              DOUBLE PRECISION,
  p_lon              DOUBLE PRECISION,
  p_today            TEXT,
  p_is_premium       BOOLEAN,
  p_capture_tokens   INT,
  p_capture_radius_m INT
)
RETURNS JSON LANGUAGE plpgsql AS $$
DECLARE
  v_base      RECORD;
  v_season_id UUID;
  v_bonus_pts INT;
  v_bonus_claimed BOOLEAN;
  v_dist_m    DOUBLE PRECISION;
  v_is_lucky  BOOLEAN := FALSE;
  v_is_koth   BOOLEAN := FALSE;
  v_koth_mult INT := 1;
  v_bounty    INT := 0;
  v_is_ghost  BOOLEAN := FALSE;
  v_multiplier INT := 1;
  v_daily_bonus INT := 0;
  FIRST_CAPTURE_BONUS CONSTANT INT := 25;
  BOUNTY_PER_BASE CONSTANT INT := 15;
BEGIN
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

  IF v_base.dist_m > p_capture_radius_m THEN
    RETURN json_build_object(
      'error', format('Too far from base (%sm, max %sm)',
                      ROUND(v_base.dist_m::numeric), p_capture_radius_m),
      'code', 'too_far'
    );
  END IF;

  IF v_base.captured_by = p_player_id THEN
    RETURN json_build_object('error', 'You already own this base', 'code', 'own_base');
  END IF;

  IF p_team_id IS NOT NULL AND v_base.team_id = p_team_id THEN
    RETURN json_build_object('error', 'Cannot capture your teammate''s base', 'code', 'teammate_base');
  END IF;

  -- Check KOTH status and read multiplier from column
  SELECT kb.multiplier INTO v_koth_mult
  FROM koth_bases kb
  JOIN seasons s ON s.id = kb.season_id AND s.ended_at IS NULL
  WHERE kb.base_id = p_base_id;

  v_is_koth := (v_koth_mult IS NOT NULL);

  -- KOTH: 1-hour recapture cooldown instead of same-day protection
  IF v_is_koth THEN
    IF v_base.captured_at IS NOT NULL
       AND v_base.captured_at > NOW() - INTERVAL '1 hour' THEN
      RETURN json_build_object(
        'error', 'This KOTH base was captured less than 1 hour ago — try again soon',
        'code', 'koth_cooldown'
      );
    END IF;
  ELSE
    -- Normal same-day protection
    IF v_base.captured_at IS NOT NULL
       AND (v_base.captured_at AT TIME ZONE 'UTC')::DATE = p_today::DATE THEN
      RETURN json_build_object(
        'error', 'This base was captured today — it''s protected until midnight',
        'code', 'captured_today'
      );
    END IF;
  END IF;

  -- Fortification check (KOTH bases skip this — they can never be fortified)
  IF NOT v_is_koth AND v_base.fortified_until::DATE = p_today::DATE THEN
    RETURN json_build_object('error', 'This base is fortified — come back tomorrow', 'code', 'fortified');
  END IF;

  v_is_ghost := COALESCE(v_base.is_ghost, FALSE);

  IF NOT p_is_premium AND NOT v_is_ghost AND p_capture_tokens <= 0 THEN
    RETURN json_build_object('error', 'No capture tokens remaining today', 'code', 'no_tokens');
  END IF;

  IF NOT p_is_premium AND NOT v_is_ghost THEN
    UPDATE players SET capture_tokens = capture_tokens - 1 WHERE id = p_player_id;
  END IF;

  -- Bonus calculation
  v_bonus_claimed := (v_base.bonus_claimed_date::DATE = p_today::DATE);
  v_bonus_pts     := CASE
    WHEN v_bonus_claimed THEN 0
    ELSE COALESCE(v_base.capture_bonus_pts, 50) + FIRST_CAPTURE_BONUS
  END;

  IF COALESCE(v_base.is_stronghold, FALSE) THEN
    v_bonus_pts := v_bonus_pts + 20;
  END IF;

  -- Lucky base (3x) — KOTH bases are excluded from lucky picks now
  v_is_lucky := EXISTS(
    SELECT 1 FROM lucky_bases
    WHERE base_id = p_base_id AND active_date = p_today::DATE AND claimed_by IS NULL
  );
  IF v_is_lucky THEN
    v_multiplier := 3;
    UPDATE lucky_bases SET claimed_by = p_player_id
    WHERE base_id = p_base_id AND active_date = p_today::DATE AND claimed_by IS NULL;
  END IF;

  -- KOTH multiplier from column (overrides lucky)
  IF v_is_koth THEN
    v_multiplier := v_koth_mult;
  END IF;

  -- Bounty: 15 pts per base above 4 (reduced from 25)
  IF v_base.captured_by IS NOT NULL THEN
    SELECT COALESCE((COUNT(*)::INT - 4) * BOUNTY_PER_BASE, 0) INTO v_bounty
    FROM base_ownership
    WHERE captured_by = v_base.captured_by;
    IF v_bounty < 0 THEN v_bounty := 0; END IF;
  END IF;

  v_bonus_pts := v_bonus_pts * v_multiplier + v_bounty;

  -- Daily active bonus (+25 for first action of the day)
  v_daily_bonus := award_daily_active_bonus(p_player_id, p_team_id, p_today::DATE);
  v_bonus_pts := v_bonus_pts + v_daily_bonus;

  SELECT id INTO v_season_id
  FROM seasons
  WHERE city_id = v_base.b_city_id AND ended_at IS NULL
  ORDER BY season_num DESC LIMIT 1;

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

  IF v_base.captured_by IS NOT NULL THEN
    INSERT INTO base_history (base_id, player_id, team_id, action, points, season_id)
    VALUES (p_base_id, v_base.captured_by, v_base.team_id, 'lost', 0, v_season_id);
  END IF;

  UPDATE base_ownership
  SET team_id            = p_team_id,
      captured_by        = p_player_id,
      captured_at        = NOW(),
      lock_expires_at    = NULL,
      consecutive_days   = 0,
      is_stronghold      = FALSE,
      is_ghost           = FALSE,
      season_id          = v_season_id,
      fortified_until    = CASE WHEN v_is_koth THEN NULL ELSE p_today::DATE END,
      bonus_claimed_date = CASE WHEN NOT v_bonus_claimed THEN p_today::DATE ELSE bonus_claimed_date END,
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
-- Q6: Visit income 3 pts/hr (change from 1)
-- Done in Python backend (visit.py VISIT_PTS constant), no SQL needed.
-- ─────────────────────────────────────────────────────────────────────────────


-- ─────────────────────────────────────────────────────────────────────────────
-- Q7: Premium = 20 tokens/day (instead of unlimited)
-- Q8: Token refresh city-local midnight
-- ─────────────────────────────────────────────────────────────────────────────

-- Unschedule old UTC-fixed token reset
SELECT cron.unschedule('reset-capture-tokens');

-- City-aware token reset at local midnight
CREATE OR REPLACE FUNCTION reset_capture_tokens_cityaware()
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
  v_city RECORD;
BEGIN
  FOR v_city IN
    SELECT id, timezone FROM cities
    WHERE EXTRACT(HOUR FROM NOW() AT TIME ZONE timezone) = 0
  LOOP
    -- Free players: 5 tokens. Premium: 20 tokens.
    UPDATE players
    SET capture_tokens = CASE WHEN is_premium THEN 20 ELSE 5 END,
        tokens_reset_at = (NOW() AT TIME ZONE v_city.timezone)::DATE
    WHERE city_id = v_city.id;
  END LOOP;
END;
$$;

SELECT cron.schedule('reset-capture-tokens', '0 * * * *', 'SELECT reset_capture_tokens_cityaware()');


-- ─────────────────────────────────────────────────────────────────────────────
-- Add koth_cooldown to error map (handled in Python)
-- Update bounty view with new rate
-- ─────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE VIEW player_bounties AS
SELECT
  bo.captured_by AS player_id,
  p.username,
  p.team_id,
  COUNT(*) AS bases_held,
  (COUNT(*)::INT - 4) * 15 AS bounty_bonus
FROM base_ownership bo
JOIN players p ON p.id = bo.captured_by
WHERE bo.captured_by IS NOT NULL
GROUP BY bo.captured_by, p.username, p.team_id
HAVING COUNT(*) >= 5;
