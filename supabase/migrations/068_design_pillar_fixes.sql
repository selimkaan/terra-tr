-- 068: Design-pillar fixes — restore the defender sprint, fix the fortify
--      stalemate, window-gate passive income, implement team diminishing
--      returns, and equalize capture tokens (5/day flat).
--
-- 1. REVENGE WINDOW: capture auto-fortified bases until midnight, which made
--    the "defender sprint" (the design's #1 pillar) literally impossible.
--    Now the player/team that just LOST a base has 2 hours to retake it —
--    nothing blocks the revenge capture except distance, tokens, and the
--    08:00-20:00 window. A successful retake re-protects the base as normal.
--
-- 2. FORTIFY ECONOMY: fortify was free AND point-positive (+20/+30), making
--    "fortify everything every morning" the dominant no-contact strategy.
--    Fortify now pays 0 for your own base and +10 for a teammate's (small
--    coordination reward). Its value is protection + streak, not income.
--    Also fixes a latent bug: do_fortify ignored its pts parameters.
--
-- 3. PASSIVE WINDOW: passive points accrued 24/7 while attacking was
--    window-locked to 08:00-20:00 — holding out-earned playing by ~10x.
--    The hourly tick now only pays during each city's 08:00-20:00 window
--    (UTC window for city-less global bases). Also fixes cross-city
--    double-payment of global bases via a per-run paid-set.
--
-- 4. TEAM DIMINISHING RETURNS (locked design, never implemented): team-credited
--    points now scale so a full team of 5 earns ~2.2x a solo player's output
--    (1.0x/1.4x/1.7x/2.0x/2.2x total by member count), not 5x linearly.
--    Personal points are untouched.
--
-- 5. TOKENS 5/DAY FLAT (locked design): premium had 20 tokens AND a full
--    bypass of the token check in do_capture (= unlimited captures) — direct
--    pay-to-win in a district-competitive game. Everyone now gets 5/day and
--    spends them equally; ghost bases remain token-free. Premium keeps its
--    convenience perks (auto-actions, analytics, intel report).

-- ─────────────────────────────────────────────────────────────────────────────
-- Team diminishing returns: total team output at N members ≈ N × factor(N)
--   1 → 1.0x · 2 → 1.4x · 3 → 1.7x · 4 → 2.0x · 5 → 2.2x
-- ─────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION team_scale_factor(p_members INT)
RETURNS NUMERIC LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN COALESCE(p_members, 1) <= 1 THEN 1.00
    WHEN p_members = 2 THEN 0.70
    WHEN p_members = 3 THEN 0.57
    WHEN p_members = 4 THEN 0.50
    ELSE 0.44
  END;
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- Tokens: 5/day for everyone
-- ─────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION reset_capture_tokens_cityaware()
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
  v_city RECORD;
BEGIN
  FOR v_city IN
    SELECT id, timezone FROM cities
  LOOP
    UPDATE players
    SET capture_tokens = 5,
        tokens_reset_at = (NOW() AT TIME ZONE v_city.timezone)::DATE
    WHERE city_id = v_city.id
      AND tokens_reset_at < (NOW() AT TIME ZONE v_city.timezone)::DATE;
  END LOOP;

  UPDATE players
  SET capture_tokens = 5,
      tokens_reset_at = CURRENT_DATE
  WHERE city_id IS NULL
    AND tokens_reset_at < CURRENT_DATE;
END;
$$;

CREATE OR REPLACE FUNCTION maybe_refresh_tokens(p_player_id UUID, p_today TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  UPDATE players
  SET capture_tokens = 5,
      tokens_reset_at = p_today::DATE
  WHERE id = p_player_id
    AND tokens_reset_at < p_today::DATE;
END;
$$;

-- One-time heal: premium players holding >5 tokens drop to 5 at next reset
-- naturally; cap immediately so today isn't a 20-capture last hurrah.
UPDATE players SET capture_tokens = 5 WHERE capture_tokens > 5;

-- ─────────────────────────────────────────────────────────────────────────────
-- do_capture: revenge window + token equality + scaled team credit
-- (based on the 061 definition — the latest)
-- ─────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION do_capture(
  p_player_id        UUID,
  p_team_id          UUID,
  p_base_id          TEXT,
  p_lat              DOUBLE PRECISION,
  p_lon              DOUBLE PRECISION,
  p_today            TEXT DEFAULT NULL,
  p_is_premium       BOOLEAN DEFAULT FALSE,
  p_capture_tokens   INT DEFAULT 0,
  p_capture_radius_m INT DEFAULT 100
)
RETURNS JSON LANGUAGE plpgsql AS $$
DECLARE
  v_base           RECORD;
  v_player         RECORD;
  v_season_id      UUID;
  v_bonus_pts      INT;
  v_bonus_claimed  BOOLEAN;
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
  v_revenge        BOOLEAN := FALSE;
  v_member_count   INT;
  CAPTURE_RADIUS_M CONSTANT INT := 100;
  CAPTURE_WINDOW_START CONSTANT INT := 8;
  CAPTURE_WINDOW_END   CONSTANT INT := 20;
  FIRST_CAPTURE_BONUS CONSTANT INT := 25;
  BOUNTY_PER_BASE CONSTANT INT := 15;
  REVENGE_WINDOW CONSTANT INTERVAL := INTERVAL '2 hours';
BEGIN
  SELECT is_premium, capture_tokens
  INTO v_player
  FROM players
  WHERE id = p_player_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN json_build_object('error', 'Player not found', 'code', 'not_found');
  END IF;

  -- Self-healing token refresh
  PERFORM maybe_refresh_tokens(p_player_id, (NOW() AT TIME ZONE COALESCE(
    (SELECT timezone FROM cities WHERE id = (SELECT city_id FROM players WHERE id = p_player_id)),
    'UTC'
  ))::DATE::TEXT);
  SELECT capture_tokens INTO v_player.capture_tokens
  FROM players WHERE id = p_player_id;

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

  SELECT COALESCE(c.timezone, 'UTC') INTO v_city_tz
  FROM cities c WHERE c.id = v_base.b_city_id;
  IF v_city_tz IS NULL THEN v_city_tz := 'UTC'; END IF;

  v_local_today := (NOW() AT TIME ZONE v_city_tz)::DATE;
  v_local_hour  := EXTRACT(HOUR FROM NOW() AT TIME ZONE v_city_tz)::INT;

  IF v_local_hour < CAPTURE_WINDOW_START OR v_local_hour >= CAPTURE_WINDOW_END THEN
    RETURN json_build_object(
      'error', format('Captures only allowed between %s:00 and %s:00 local time',
                      LPAD(CAPTURE_WINDOW_START::TEXT, 2, '0'),
                      LPAD(CAPTURE_WINDOW_END::TEXT, 2, '0')),
      'code', 'outside_window'
    );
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

  -- REVENGE WINDOW: the player/team that lost this base in the last 2 hours
  -- may retake it despite same-day protection and fortification. This is the
  -- defender sprint the game is designed around.
  v_revenge := v_base.captured_at IS NOT NULL
    AND v_base.captured_at > NOW() - REVENGE_WINDOW
    AND EXISTS (
      SELECT 1 FROM base_history bh
      WHERE bh.base_id = p_base_id
        AND bh.action = 'lost'
        AND bh.created_at > NOW() - REVENGE_WINDOW
        AND (bh.player_id = p_player_id
             OR (p_team_id IS NOT NULL AND bh.team_id = p_team_id))
    );

  SELECT kb.multiplier INTO v_koth_mult
  FROM koth_bases kb
  JOIN seasons s ON s.id = kb.season_id AND s.ended_at IS NULL
  WHERE kb.base_id = p_base_id;

  v_is_koth := (v_koth_mult IS NOT NULL);

  IF v_is_koth THEN
    IF v_base.captured_at IS NOT NULL
       AND v_base.captured_at > NOW() - INTERVAL '1 hour' THEN
      RETURN json_build_object(
        'error', 'This KOTH base was captured less than 1 hour ago',
        'code', 'koth_cooldown'
      );
    END IF;
  ELSE
    IF NOT v_revenge
       AND v_base.captured_at IS NOT NULL
       AND (v_base.captured_at AT TIME ZONE v_city_tz)::DATE = v_local_today THEN
      RETURN json_build_object(
        'error', 'This base was captured today — protected until midnight (unless you just lost it: 2h to strike back)',
        'code', 'captured_today'
      );
    END IF;
  END IF;

  IF NOT v_is_koth AND NOT v_revenge
     AND v_base.fortified_until IS NOT NULL
     AND v_base.fortified_until::DATE = v_local_today THEN
    RETURN json_build_object('error', 'This base is fortified — come back tomorrow', 'code', 'fortified');
  END IF;

  v_is_ghost := COALESCE(v_base.is_ghost, FALSE);

  -- Tokens: 5/day flat for everyone (locked design). Ghost bases stay free.
  IF NOT v_is_ghost AND v_player.capture_tokens <= 0 THEN
    RETURN json_build_object('error', 'No capture tokens remaining today', 'code', 'no_tokens');
  END IF;

  IF NOT v_is_ghost THEN
    UPDATE players SET capture_tokens = capture_tokens - 1 WHERE id = p_player_id;
  END IF;

  v_bonus_claimed := (v_base.bonus_claimed_date IS NOT NULL
                      AND v_base.bonus_claimed_date::DATE = v_local_today);
  v_bonus_pts := CASE
    WHEN v_bonus_claimed THEN 0
    ELSE COALESCE(v_base.capture_bonus_pts, 50) + FIRST_CAPTURE_BONUS
  END;

  IF COALESCE(v_base.is_stronghold, FALSE) THEN
    v_bonus_pts := v_bonus_pts + 20;
  END IF;

  v_is_lucky := EXISTS(
    SELECT 1 FROM lucky_bases
    WHERE base_id = p_base_id AND active_date = v_local_today AND claimed_by IS NULL
  );
  IF v_is_lucky THEN
    v_multiplier := 3;
    UPDATE lucky_bases SET claimed_by = p_player_id
    WHERE base_id = p_base_id AND active_date = v_local_today AND claimed_by IS NULL;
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

  v_daily_bonus := award_daily_active_bonus(p_player_id, p_team_id, v_local_today);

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

  -- Team credit with diminishing returns (locked design: 1.0x-2.2x total)
  IF p_team_id IS NOT NULL AND v_bonus_pts > 0 THEN
    SELECT member_count INTO v_member_count FROM teams WHERE id = p_team_id;
    UPDATE teams
    SET total_points  = total_points  + ROUND(v_bonus_pts * team_scale_factor(v_member_count)),
        season_points = season_points + ROUND(v_bonus_pts * team_scale_factor(v_member_count))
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
    'is_revenge',            v_revenge,
    'daily_bonus',           v_daily_bonus
  );
END;
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- do_fortify: defensive tool, not income — and actually honor the pts params
-- ─────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION do_fortify(
  p_player_id            UUID,
  p_team_id              UUID,
  p_base_id              TEXT,
  p_lat                  DOUBLE PRECISION,
  p_lon                  DOUBLE PRECISION,
  p_today                TEXT DEFAULT NULL,
  p_capture_radius_m     INT DEFAULT 100,
  p_fortify_own_pts      INT DEFAULT 0,
  p_fortify_teammate_pts INT DEFAULT 10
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
  v_member_count      INT;
  FORTIFY_RADIUS_M    CONSTANT INT := 100;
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

  UPDATE base_ownership SET fortified_until = v_local_today WHERE base_id = p_base_id;

  v_pts := CASE WHEN v_is_teammate_owner AND NOT v_is_owner
                THEN COALESCE(p_fortify_teammate_pts, 10)
                ELSE COALESCE(p_fortify_own_pts, 0)
           END;

  IF v_pts > 0 THEN
    UPDATE players
    SET total_points  = total_points  + v_pts,
        season_points = season_points + v_pts,
        xp            = xp            + v_pts,
        last_active_at = NOW()
    WHERE id = p_player_id;

    IF p_team_id IS NOT NULL THEN
      SELECT member_count INTO v_member_count FROM teams WHERE id = p_team_id;
      UPDATE teams
      SET total_points  = total_points  + ROUND(v_pts * team_scale_factor(v_member_count)),
          season_points = season_points + ROUND(v_pts * team_scale_factor(v_member_count))
      WHERE id = p_team_id;
    END IF;
  ELSE
    UPDATE players SET last_active_at = NOW() WHERE id = p_player_id;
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

-- ─────────────────────────────────────────────────────────────────────────────
-- run_passive_tick: window-gated, cross-city deduped, team-scaled
-- ─────────────────────────────────────────────────────────────────────────────

-- Helper: tick one scope (a city, or NULL for city-less global bases).
-- Reads/fills the caller's _tick_paid temp table so a base pays at most once
-- per hourly run even when reachable from several scopes.
CREATE OR REPLACE FUNCTION _tick_one_scope(p_city_id TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
  v_team   RECORD;
  v_player RECORD;
  v_solo   RECORD;
BEGIN
  DROP TABLE IF EXISTS _scope_team_mults;
  CREATE TEMP TABLE _scope_team_mults AS
    SELECT * FROM team_corridor_multipliers(p_city_id) m
    WHERE NOT EXISTS (SELECT 1 FROM _tick_paid tp WHERE tp.base_id = m.base_id);

  -- Team tick: base rate (2 × corridor mult) + consecutive_days (capped 7) × KOTH 2x,
  -- scaled by team size (diminishing returns).
  FOR v_team IN
    SELECT m.team_id,
           ROUND(SUM(
             (m.multiplier * 2 + LEAST(bo.consecutive_days, 7))
             * CASE WHEN EXISTS(
                 SELECT 1 FROM koth_bases kb
                 JOIN seasons s ON s.id = kb.season_id AND s.ended_at IS NULL
                 WHERE kb.base_id = m.base_id
               ) THEN 2 ELSE 1 END
           ) * team_scale_factor(t.member_count)) AS pts
    FROM _scope_team_mults m
    JOIN base_ownership bo ON bo.base_id = m.base_id
    JOIN teams t ON t.id = m.team_id
    GROUP BY m.team_id, t.member_count
  LOOP
    UPDATE teams
    SET total_points  = total_points  + v_team.pts,
        season_points = season_points + v_team.pts
    WHERE id = v_team.team_id;
  END LOOP;

  -- Individual player tick (team bases they personally captured) — unscaled,
  -- personal output is personal.
  FOR v_player IN
    SELECT bo.captured_by AS player_id,
           ROUND(SUM(
             (m.multiplier * 2 + LEAST(bo.consecutive_days, 7))
             * CASE WHEN EXISTS(
                 SELECT 1 FROM koth_bases kb
                 JOIN seasons s ON s.id = kb.season_id AND s.ended_at IS NULL
                 WHERE kb.base_id = m.base_id
               ) THEN 2 ELSE 1 END
           )) AS pts
    FROM _scope_team_mults m
    JOIN base_ownership bo ON bo.base_id = m.base_id
    WHERE bo.captured_by IS NOT NULL
    GROUP BY bo.captured_by
  LOOP
    UPDATE players
    SET total_points  = total_points  + v_player.pts,
        season_points = season_points + v_player.pts,
        xp            = xp            + v_player.pts
    WHERE id = v_player.player_id;
  END LOOP;

  INSERT INTO _tick_paid (base_id)
  SELECT DISTINCT base_id FROM _scope_team_mults
  ON CONFLICT DO NOTHING;

  DROP TABLE IF EXISTS _scope_team_mults;

  -- Solo player tick (no team, corridor-aware)
  DROP TABLE IF EXISTS _scope_solo_mults;
  CREATE TEMP TABLE _scope_solo_mults AS
    SELECT * FROM solo_corridor_multipliers(p_city_id) m
    WHERE NOT EXISTS (SELECT 1 FROM _tick_paid tp WHERE tp.base_id = m.base_id);

  FOR v_solo IN
    SELECT s.player_id,
           ROUND(SUM(
             (s.multiplier * 2 + LEAST(bo.consecutive_days, 7))
             * CASE WHEN EXISTS(
                 SELECT 1 FROM koth_bases kb
                 JOIN seasons s2 ON s2.id = kb.season_id AND s2.ended_at IS NULL
                 WHERE kb.base_id = s.base_id
               ) THEN 2 ELSE 1 END
           )) AS pts
    FROM _scope_solo_mults s
    JOIN base_ownership bo ON bo.base_id = s.base_id
    GROUP BY s.player_id
  LOOP
    UPDATE players
    SET total_points  = total_points  + v_solo.pts,
        season_points = season_points + v_solo.pts,
        xp            = xp            + v_solo.pts
    WHERE id = v_solo.player_id;
  END LOOP;

  INSERT INTO _tick_paid (base_id)
  SELECT DISTINCT base_id FROM _scope_solo_mults
  ON CONFLICT DO NOTHING;

  DROP TABLE IF EXISTS _scope_solo_mults;
END;
$$;


CREATE OR REPLACE FUNCTION run_passive_tick()
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
  v_city RECORD;
  v_hour INT;
BEGIN
  DROP TABLE IF EXISTS _tick_paid;
  CREATE TEMP TABLE _tick_paid (base_id TEXT PRIMARY KEY);

  -- Each city pays only during its own 08:00-20:00 play window — the game
  -- rewards holding while the game is actually live, not sleeping.
  FOR v_city IN SELECT id AS city_id, timezone FROM cities LOOP
    v_hour := EXTRACT(HOUR FROM NOW() AT TIME ZONE COALESCE(v_city.timezone, 'UTC'))::INT;
    IF v_hour < 8 OR v_hour >= 20 THEN
      CONTINUE;
    END IF;
    PERFORM _tick_one_scope(v_city.city_id);
  END LOOP;

  -- City-less global bases not already paid via a city pass: UTC window
  -- (matches do_capture, which uses UTC for cityless bases).
  v_hour := EXTRACT(HOUR FROM NOW() AT TIME ZONE 'UTC')::INT;
  IF v_hour >= 8 AND v_hour < 20 THEN
    PERFORM _tick_one_scope(NULL);
  END IF;

  DROP TABLE IF EXISTS _tick_paid;
END;
$$;
