-- Migration: 040
-- Fix: restore the +25 first-capture daily bonus that was dropped in 037/039 rewrite.
-- The bonus is added BEFORE multipliers (lucky 3x, koth 2x) so it gets multiplied too.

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
  v_bounty    INT := 0;
  v_is_ghost  BOOLEAN := FALSE;
  v_multiplier INT := 1;
  FIRST_CAPTURE_BONUS CONSTANT INT := 25;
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

  IF v_base.captured_at IS NOT NULL
     AND (v_base.captured_at AT TIME ZONE 'UTC')::DATE = p_today::DATE THEN
    RETURN json_build_object(
      'error', 'This base was captured today — it''s protected until midnight',
      'code', 'captured_today'
    );
  END IF;

  v_is_koth := EXISTS(
    SELECT 1 FROM koth_bases kb
    JOIN seasons s ON s.id = kb.season_id AND s.ended_at IS NULL
    WHERE kb.base_id = p_base_id
  );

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

  -- Determine capture bonus: base value + 25 daily first-capture bonus
  v_bonus_claimed := (v_base.bonus_claimed_date::DATE = p_today::DATE);
  v_bonus_pts     := CASE
    WHEN v_bonus_claimed THEN 0
    ELSE COALESCE(v_base.capture_bonus_pts, 50) + FIRST_CAPTURE_BONUS
  END;

  -- Stronghold bonus
  IF COALESCE(v_base.is_stronghold, FALSE) THEN
    v_bonus_pts := v_bonus_pts + 20;
  END IF;

  -- Lucky base (3x)
  v_is_lucky := EXISTS(
    SELECT 1 FROM lucky_bases
    WHERE base_id = p_base_id AND active_date = p_today::DATE AND claimed_by IS NULL
  );
  IF v_is_lucky THEN
    v_multiplier := 3;
    UPDATE lucky_bases SET claimed_by = p_player_id
    WHERE base_id = p_base_id AND active_date = p_today::DATE AND claimed_by IS NULL;
  END IF;

  -- KOTH (2x) — overrides lucky if both
  IF v_is_koth THEN
    v_multiplier := 2;
  END IF;

  -- Bounty
  IF v_base.captured_by IS NOT NULL THEN
    SELECT COALESCE((COUNT(*)::INT - 4) * 25, 0) INTO v_bounty
    FROM base_ownership
    WHERE captured_by = v_base.captured_by;
    IF v_bounty < 0 THEN v_bounty := 0; END IF;
  END IF;

  -- Apply multiplier and bounty
  v_bonus_pts := v_bonus_pts * v_multiplier + v_bounty;

  SELECT id INTO v_season_id
  FROM seasons
  WHERE city_id = v_base.b_city_id AND ended_at IS NULL
  ORDER BY season_num DESC
  LIMIT 1;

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
    'multiplier',            v_multiplier
  );
END;
$$;
