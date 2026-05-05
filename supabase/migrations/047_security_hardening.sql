-- 047: Security hardening — RLS on unprotected tables, fix do_capture trust boundary,
-- fix notifications RLS identity, add missing indexes.

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. Enable RLS on all unprotected tables.
--    Default deny-write: only service_role (backend) can INSERT/UPDATE/DELETE.
--    SELECT remains open for tables that the backend reads via service key anyway.
-- ─────────────────────────────────────────────────────────────────────────────

-- cities — public read, service-role write
ALTER TABLE cities ENABLE ROW LEVEL SECURITY;
CREATE POLICY cities_select ON cities FOR SELECT USING (true);

-- bases — public read, service-role write
ALTER TABLE bases ENABLE ROW LEVEL SECURITY;
CREATE POLICY bases_select ON bases FOR SELECT USING (true);

-- seasons — public read, service-role write
ALTER TABLE seasons ENABLE ROW LEVEL SECURITY;
CREATE POLICY seasons_select ON seasons FOR SELECT USING (true);

-- capture_events — service-role only (audit log, no client reads needed)
ALTER TABLE capture_events ENABLE ROW LEVEL SECURITY;

-- passive_point_ticks — service-role only
ALTER TABLE passive_point_ticks ENABLE ROW LEVEL SECURITY;

-- trophies — players can read their own, service-role writes
ALTER TABLE trophies ENABLE ROW LEVEL SECURITY;
CREATE POLICY trophies_select ON trophies FOR SELECT
  USING (player_id IN (SELECT id FROM players WHERE auth_id = auth.uid()));

-- spoofing_flags — service-role only (players must never read or clear their flags)
ALTER TABLE spoofing_flags ENABLE ROW LEVEL SECURITY;

-- team_join_requests — service-role only
ALTER TABLE team_join_requests ENABLE ROW LEVEL SECURITY;

-- season_battles — service-role only
ALTER TABLE season_battles ENABLE ROW LEVEL SECURITY;

-- season_battle_participants — service-role only
DO $$ BEGIN
  ALTER TABLE season_battle_participants ENABLE ROW LEVEL SECURITY;
EXCEPTION WHEN undefined_table THEN NULL;
END $$;

-- season_awards — public read (displayed on profile), service-role write
ALTER TABLE season_awards ENABLE ROW LEVEL SECURITY;
CREATE POLICY season_awards_select ON season_awards FOR SELECT USING (true);


-- ─────────────────────────────────────────────────────────────────────────────
-- 2. Fix notifications RLS — use players.auth_id join instead of auth.uid()
-- ─────────────────────────────────────────────────────────────────────────────

DROP POLICY IF EXISTS "Players can read own notifications" ON notifications;
CREATE POLICY notifications_player_read ON notifications FOR SELECT
  USING (player_id IN (SELECT id FROM players WHERE auth_id = auth.uid()));

-- Allow players to mark their own notifications as read
CREATE POLICY notifications_player_update ON notifications FOR UPDATE
  USING (player_id IN (SELECT id FROM players WHERE auth_id = auth.uid()))
  WITH CHECK (player_id IN (SELECT id FROM players WHERE auth_id = auth.uid()));


-- ─────────────────────────────────────────────────────────────────────────────
-- 3. Fix do_capture: read is_premium and capture_tokens from the DB
--    instead of trusting caller-supplied values.
--    Also hardcode capture_radius_m to 30 (the locked design decision).
-- ─────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION do_capture(
  p_player_id        UUID,
  p_team_id          UUID,
  p_base_id          TEXT,
  p_lat              DOUBLE PRECISION,
  p_lon              DOUBLE PRECISION,
  p_today            TEXT,
  -- Keep old params for backwards compat but IGNORE them:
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

  -- Use DB-authoritative values instead of caller-supplied ones
  IF NOT v_player.is_premium AND NOT v_is_ghost AND v_player.capture_tokens <= 0 THEN
    RETURN json_build_object('error', 'No capture tokens remaining today', 'code', 'no_tokens');
  END IF;

  IF NOT v_player.is_premium AND NOT v_is_ghost THEN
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
-- 4. Missing indexes for season queries
-- ─────────────────────────────────────────────────────────────────────────────

CREATE INDEX IF NOT EXISTS idx_capture_events_season
  ON capture_events(season_id);

CREATE INDEX IF NOT EXISTS idx_base_history_season
  ON base_history(season_id);
