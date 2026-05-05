-- 049: Fix three critical bugs found in deep review.
--
-- BUG 1: do_capture double-awards daily_bonus (award_daily_active_bonus already
--         does its own UPDATE, then do_capture adds it again in the outer UPDATE).
-- BUG 2: do_fortify trusts caller-supplied point values — hardcode them.
-- BUG 3: run_season_reset doesn't reset capture_bonus_pts — inflated bonuses
--         bleed into the next season.

-- ─────────────────────────────────────────────────────────────────────────────
-- FIX 1: do_capture — stop adding v_daily_bonus into v_bonus_pts
-- The function award_daily_active_bonus already writes the points to players
-- and teams. We must NOT fold v_daily_bonus into v_bonus_pts or it gets applied
-- a second time in the outer UPDATE.
-- ─────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION do_capture(
  p_player_id        UUID,
  p_team_id          UUID,
  p_base_id          TEXT,
  p_lat              DOUBLE PRECISION,
  p_lon              DOUBLE PRECISION,
  p_today            TEXT,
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
  CAPTURE_RADIUS_M CONSTANT INT := 30;
  FIRST_CAPTURE_BONUS CONSTANT INT := 25;
  BOUNTY_PER_BASE CONSTANT INT := 15;
BEGIN
  -- Lock and read the PLAYER row to get authoritative is_premium / capture_tokens
  SELECT is_premium, capture_tokens
  INTO v_player
  FROM players
  WHERE id = p_player_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN json_build_object('error', 'Player not found', 'code', 'not_found');
  END IF;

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

  SELECT kb.multiplier INTO v_koth_mult
  FROM koth_bases kb
  JOIN seasons s ON s.id = kb.season_id AND s.ended_at IS NULL
  WHERE kb.base_id = p_base_id;

  v_is_koth := (v_koth_mult IS NOT NULL);

  IF v_is_koth THEN
    IF v_base.captured_at IS NOT NULL
       AND v_base.captured_at > NOW() - INTERVAL '1 hour' THEN
      RETURN json_build_object(
        'error', 'This KOTH base was captured less than 1 hour ago — try again soon',
        'code', 'koth_cooldown'
      );
    END IF;
  ELSE
    IF v_base.captured_at IS NOT NULL
       AND (v_base.captured_at AT TIME ZONE 'UTC')::DATE = p_today::DATE THEN
      RETURN json_build_object(
        'error', 'This base was captured today — it''s protected until midnight',
        'code', 'captured_today'
      );
    END IF;
  END IF;

  IF NOT v_is_koth AND v_base.fortified_until::DATE = p_today::DATE THEN
    RETURN json_build_object('error', 'This base is fortified — come back tomorrow', 'code', 'fortified');
  END IF;

  v_is_ghost := COALESCE(v_base.is_ghost, FALSE);

  IF NOT v_player.is_premium AND NOT v_is_ghost AND v_player.capture_tokens <= 0 THEN
    RETURN json_build_object('error', 'No capture tokens remaining today', 'code', 'no_tokens');
  END IF;

  IF NOT v_player.is_premium AND NOT v_is_ghost THEN
    UPDATE players SET capture_tokens = capture_tokens - 1 WHERE id = p_player_id;
  END IF;

  v_bonus_claimed := (v_base.bonus_claimed_date::DATE = p_today::DATE);
  v_bonus_pts     := CASE
    WHEN v_bonus_claimed THEN 0
    ELSE COALESCE(v_base.capture_bonus_pts, 50) + FIRST_CAPTURE_BONUS
  END;

  IF COALESCE(v_base.is_stronghold, FALSE) THEN
    v_bonus_pts := v_bonus_pts + 20;
  END IF;

  v_is_lucky := EXISTS(
    SELECT 1 FROM lucky_bases
    WHERE base_id = p_base_id AND active_date = p_today::DATE AND claimed_by IS NULL
  );
  IF v_is_lucky THEN
    v_multiplier := 3;
    UPDATE lucky_bases SET claimed_by = p_player_id
    WHERE base_id = p_base_id AND active_date = p_today::DATE AND claimed_by IS NULL;
  END IF;

  IF v_is_koth THEN
    v_multiplier := v_koth_mult;
  END IF;

  IF v_base.captured_by IS NOT NULL THEN
    SELECT COALESCE((COUNT(*)::INT - 4) * BOUNTY_PER_BASE, 0) INTO v_bounty
    FROM base_ownership
    WHERE captured_by = v_base.captured_by;
    IF v_bounty < 0 THEN v_bounty := 0; END IF;
  END IF;

  v_bonus_pts := v_bonus_pts * v_multiplier + v_bounty;

  -- Daily active bonus — award_daily_active_bonus does its own UPDATE to players
  -- and teams, so we do NOT add v_daily_bonus to v_bonus_pts (that would double-count).
  v_daily_bonus := award_daily_active_bonus(p_player_id, p_team_id, p_today::DATE);

  SELECT id INTO v_season_id
  FROM seasons
  WHERE city_id = v_base.b_city_id AND ended_at IS NULL
  ORDER BY season_num DESC LIMIT 1;

  -- Award capture points (NOT including daily bonus — that was already applied above)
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
-- FIX 2: do_fortify — hardcode point values instead of trusting caller
-- ─────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION do_fortify(
  p_player_id            UUID,
  p_team_id              UUID,
  p_base_id              TEXT,
  p_lat                  DOUBLE PRECISION,
  p_lon                  DOUBLE PRECISION,
  p_today                TEXT,
  -- Keep old params for backward compat but IGNORE them:
  p_capture_radius_m     INT DEFAULT 30,
  p_fortify_own_pts      INT DEFAULT 20,
  p_fortify_teammate_pts INT DEFAULT 30
)
RETURNS JSON LANGUAGE plpgsql AS $$
DECLARE
  v_base              RECORD;
  v_is_owner          BOOLEAN;
  v_is_teammate_owner BOOLEAN;
  v_pts               INT;
  v_is_koth           BOOLEAN;
  FORTIFY_RADIUS_M    CONSTANT INT := 30;
  OWN_PTS             CONSTANT INT := 20;
  TEAMMATE_PTS        CONSTANT INT := 30;
BEGIN
  v_is_koth := EXISTS(
    SELECT 1 FROM koth_bases kb
    JOIN seasons s ON s.id = kb.season_id AND s.ended_at IS NULL
    WHERE kb.base_id = p_base_id
  );

  IF v_is_koth THEN
    RETURN json_build_object(
      'error', 'King of the Hill bases cannot be fortified',
      'code', 'koth_no_fortify'
    );
  END IF;

  SELECT
    bo.*,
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

  v_is_owner          := (v_base.captured_by = p_player_id);
  v_is_teammate_owner := (p_team_id IS NOT NULL AND v_base.team_id = p_team_id);

  IF NOT v_is_owner AND NOT v_is_teammate_owner THEN
    RETURN json_build_object(
      'error', 'You can only fortify your own base or a teammate''s base',
      'code', 'forbidden'
    );
  END IF;

  IF v_base.captured_by IS NULL AND v_base.team_id IS NULL THEN
    RETURN json_build_object('error', 'Neutral bases cannot be fortified', 'code', 'neutral');
  END IF;

  IF v_base.fortified_until::DATE = p_today::DATE THEN
    RETURN json_build_object('error', 'Base is already fortified today', 'code', 'already_fortified');
  END IF;

  -- Use hardcoded radius, not caller-supplied
  IF v_base.dist_m > FORTIFY_RADIUS_M THEN
    RETURN json_build_object(
      'error', format('Too far from base (%sm, max %sm)',
                      ROUND(v_base.dist_m::numeric), FORTIFY_RADIUS_M),
      'code', 'too_far'
    );
  END IF;

  UPDATE base_ownership SET fortified_until = p_today::DATE WHERE base_id = p_base_id;

  -- Use hardcoded point values, not caller-supplied
  v_pts := CASE WHEN v_is_teammate_owner AND NOT v_is_owner
                THEN TEAMMATE_PTS
                ELSE OWN_PTS
           END;

  UPDATE players
  SET total_points  = total_points  + v_pts,
      season_points = season_points + v_pts,
      xp            = xp            + v_pts,
      last_active_at = NOW()
  WHERE id = p_player_id;

  IF p_team_id IS NOT NULL AND v_pts > 0 THEN
    UPDATE teams
    SET total_points  = total_points  + v_pts,
        season_points = season_points + v_pts
    WHERE id = p_team_id;
  END IF;

  INSERT INTO base_history (base_id, player_id, team_id, action, points)
  VALUES (p_base_id, p_player_id, p_team_id, 'fortified', v_pts);

  RETURN json_build_object(
    'outcome',        'fortified',
    'base_id',        p_base_id,
    'fortified_until', p_today,
    'points_awarded', v_pts
  );
END;
$$;


-- ─────────────────────────────────────────────────────────────────────────────
-- FIX 3: run_season_reset — reset capture_bonus_pts, is_ghost, fortified_until,
-- and bonus_claimed_date so inflated values don't carry into the next season.
-- ─────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION run_season_reset()
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
  v_city RECORD;
  v_new_season_id UUID;
BEGIN
  FOR v_city IN
    SELECT c.id AS city_id
    FROM cities c
  LOOP
    -- Close current season
    UPDATE seasons
    SET ended_at = NOW()
    WHERE city_id = v_city.city_id AND ended_at IS NULL;

    -- Create new season
    INSERT INTO seasons (city_id, season_num)
    SELECT v_city.city_id, COALESCE(MAX(season_num), 0) + 1
    FROM seasons WHERE city_id = v_city.city_id
    RETURNING id INTO v_new_season_id;

    -- Compute and store season awards before resetting points
    PERFORM compute_season_awards(
      (SELECT id FROM seasons WHERE city_id = v_city.city_id AND ended_at IS NOT NULL ORDER BY ended_at DESC LIMIT 1),
      v_city.city_id
    );

    -- Award trophies to top team (district champions)
    INSERT INTO trophies (player_id, team_id, type)
    SELECT p.id, t.id, 'district_champions'
    FROM teams t
    JOIN players p ON p.team_id = t.id
    WHERE t.city_id = v_city.city_id
      AND t.season_points = (
        SELECT MAX(season_points) FROM teams WHERE city_id = v_city.city_id AND season_points > 0
      )
    ON CONFLICT DO NOTHING;

    -- Award global champions trophies
    INSERT INTO trophies (player_id, team_id, type)
    SELECT p.id, t.id, 'global_champions'
    FROM teams t
    JOIN players p ON p.team_id = t.id
    WHERE t.season_points = (
      SELECT MAX(season_points) FROM teams WHERE season_points > 0
    )
    ON CONFLICT DO NOTHING;

    -- Reset player season points
    UPDATE players
    SET season_points = 0
    WHERE city_id = v_city.city_id;

    -- Reset team season points
    UPDATE teams
    SET season_points = 0
    WHERE city_id = v_city.city_id;

    -- Complete active battles
    UPDATE season_battles
    SET status = 'completed'
    WHERE status = 'active'
      AND season_year = EXTRACT(YEAR FROM NOW())::INT
      AND season_month = EXTRACT(MONTH FROM NOW())::INT;

    -- Reset base ownership for new season — including capture_bonus_pts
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
