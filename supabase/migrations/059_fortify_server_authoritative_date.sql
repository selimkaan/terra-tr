-- 059: Make do_fortify compute local date server-side (matches do_capture fix in 055).
--
-- BUG: do_fortify trusts caller-supplied p_today for the "already fortified" check
-- and for setting fortified_until. A direct RPC caller could pass a past/future date
-- to bypass fortification or lock a base for extra days.

CREATE OR REPLACE FUNCTION do_fortify(
  p_player_id            UUID,
  p_team_id              UUID,
  p_base_id              TEXT,
  p_lat                  DOUBLE PRECISION,
  p_lon                  DOUBLE PRECISION,
  p_today                TEXT DEFAULT NULL,  -- ignored for security; kept for backward compat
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
  v_local_today       DATE;
  v_city_tz           TEXT;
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
    b.city_id AS b_city_id,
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

  -- Compute local date server-side from the base's city timezone
  SELECT COALESCE(c.timezone, 'UTC') INTO v_city_tz
  FROM cities c WHERE c.id = v_base.b_city_id;
  IF v_city_tz IS NULL THEN v_city_tz := 'UTC'; END IF;

  v_local_today := (NOW() AT TIME ZONE v_city_tz)::DATE;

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

  -- Use server-computed date, not caller-supplied
  IF v_base.fortified_until IS NOT NULL AND v_base.fortified_until::DATE = v_local_today THEN
    RETURN json_build_object('error', 'Base is already fortified today', 'code', 'already_fortified');
  END IF;

  IF v_base.dist_m > FORTIFY_RADIUS_M THEN
    RETURN json_build_object(
      'error', format('Too far from base (%sm, max %sm)',
                      ROUND(v_base.dist_m::numeric), FORTIFY_RADIUS_M),
      'code', 'too_far'
    );
  END IF;

  -- Use server-computed date for fortification
  UPDATE base_ownership SET fortified_until = v_local_today WHERE base_id = p_base_id;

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
    'fortified_until', v_local_today::TEXT,
    'points_awarded', v_pts
  );
END;
$$;
