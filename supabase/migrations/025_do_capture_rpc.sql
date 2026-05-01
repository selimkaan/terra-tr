-- Migration: 025
-- Description: do_capture() and do_fortify() RPCs.
--   Collapses the entire capture / fortify flow into a single DB round trip,
--   replacing the 6-9 serial Supabase calls that caused 2-9s response times.
--
--   do_capture():  validate → deduct token → award pts → transfer ownership → log event
--   do_fortify():  validate → fortify base → award pts (player + team)
--
--   Both return JSON: { outcome: '..', ... } on success, or { error: '..', code: '..' } on
--   validation failure so the Python layer can raise the correct HTTP status.


-- ─────────────────────────────────────────────────────────────────────────────
-- do_capture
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
  v_base      RECORD;
  v_season_id UUID;
  v_bonus_pts INT;
  v_bonus_claimed BOOLEAN;
  v_dist_m    DOUBLE PRECISION;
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

  -- 5. Same-day protection (captured today = protected until midnight)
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
  v_bonus_claimed := (v_base.bonus_claimed_date::DATE = p_today::DATE);
  v_bonus_pts     := CASE WHEN v_bonus_claimed THEN 0 ELSE COALESCE(v_base.capture_bonus_pts, 50) END;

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

  -- 13. Transfer ownership
  UPDATE base_ownership
  SET team_id            = p_team_id,
      captured_by        = p_player_id,
      captured_at        = NOW(),
      lock_expires_at    = NULL,
      consecutive_days   = 0,
      is_stronghold      = FALSE,
      season_id          = v_season_id,
      fortified_until    = NULL,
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
-- do_fortify
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION do_fortify(
  p_player_id            UUID,
  p_team_id              UUID,
  p_base_id              TEXT,
  p_lat                  DOUBLE PRECISION,
  p_lon                  DOUBLE PRECISION,
  p_today                TEXT,
  p_capture_radius_m     INT,
  p_fortify_own_pts      INT,
  p_fortify_teammate_pts INT
)
RETURNS JSON LANGUAGE plpgsql AS $$
DECLARE
  v_base              RECORD;
  v_is_owner          BOOLEAN;
  v_is_teammate_owner BOOLEAN;
  v_pts               INT;
BEGIN
  -- 1. Load and lock base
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

  -- 2. Ownership check
  v_is_owner          := (v_base.captured_by = p_player_id);
  v_is_teammate_owner := (p_team_id IS NOT NULL AND v_base.team_id = p_team_id);

  IF NOT v_is_owner AND NOT v_is_teammate_owner THEN
    RETURN json_build_object(
      'error', 'You can only fortify your own base or a teammate''s base',
      'code', 'forbidden'
    );
  END IF;

  -- 3. Neutral base check
  IF v_base.captured_by IS NULL AND v_base.team_id IS NULL THEN
    RETURN json_build_object('error', 'Neutral bases cannot be fortified', 'code', 'neutral');
  END IF;

  -- 4. Already fortified
  IF v_base.fortified_until::DATE = p_today::DATE THEN
    RETURN json_build_object('error', 'Base is already fortified today', 'code', 'already_fortified');
  END IF;

  -- 5. Proximity check
  IF v_base.dist_m > p_capture_radius_m THEN
    RETURN json_build_object(
      'error', format('Too far from base (%sm, max %sm)',
                      ROUND(v_base.dist_m::numeric), p_capture_radius_m),
      'code', 'too_far'
    );
  END IF;

  -- 6. Fortify the base
  UPDATE base_ownership SET fortified_until = p_today::DATE WHERE base_id = p_base_id;

  -- 7. Award points
  v_pts := CASE WHEN v_is_teammate_owner AND NOT v_is_owner
                THEN p_fortify_teammate_pts
                ELSE p_fortify_own_pts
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

  RETURN json_build_object(
    'outcome',        'fortified',
    'base_id',        p_base_id,
    'fortified_until', p_today,
    'points_awarded', v_pts
  );
END;
$$;
