-- 063: Fix sticker evaluation gaps, battle FK on player delete, season reset timezone.
--
-- 1. Sticker RPC: add missing s34 (Regular, 10 visits), s24 (Revenge), s27 (KotH)
-- 2. Sticker RPC: add walking sticker definitions (s08-s12) to align with RPC
-- 3. Battle FK: add ON DELETE SET NULL to season_battles.challenger_id / challenged_id
-- 4. Season reset: make city-aware (local midnight on 1st of each month)
-- 5. Drop orphaned corridor_mult() function from migration 045


-- ─────────────────────────────────────────────────────────────────────────────
-- 1. Fix check_and_award_stickers — add missing evaluations
-- ─────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION check_and_award_stickers(p_player_id UUID)
RETURNS JSON LANGUAGE plpgsql AS $$
DECLARE
  v_player       RECORD;
  v_new_stickers TEXT[] := '{}';
  v_capture_count INT;
  v_distance_km   FLOAT;
  v_fortify_count  INT;
  v_max_streak     INT;
  v_friend_count   INT;
  v_team_size      INT;
  v_corridor_max   INT;
  v_battle_wins    INT;
  v_battle_losses  INT;
  v_trophy_count   INT;
  v_visit_count    INT;
  v_revenge_count  INT;
  v_koth_captures  INT;
BEGIN
  -- Load player stats
  SELECT * INTO v_player FROM players WHERE id = p_player_id;
  IF NOT FOUND THEN RETURN '[]'::JSON; END IF;

  v_capture_count := COALESCE(v_player.all_time_captures, 0);
  v_distance_km   := COALESCE(v_player.distance_walked_m, 0) / 1000.0;

  -- Fortify count
  SELECT COUNT(*) INTO v_fortify_count
  FROM base_history WHERE player_id = p_player_id AND action = 'fortified';

  -- Max consecutive days streak
  SELECT COALESCE(MAX(consecutive_days), 0) INTO v_max_streak
  FROM base_ownership
  WHERE captured_by = p_player_id OR (
    v_player.team_id IS NOT NULL AND team_id = v_player.team_id
  );

  -- Friend count
  SELECT COUNT(*) INTO v_friend_count
  FROM friends
  WHERE status = 'accepted'
    AND (requester_id = p_player_id OR addressee_id = p_player_id);

  -- Team size
  IF v_player.team_id IS NOT NULL THEN
    SELECT COUNT(*) INTO v_team_size FROM players WHERE team_id = v_player.team_id;
  ELSE
    v_team_size := 0;
  END IF;

  -- Max corridor size
  v_corridor_max := 1;
  IF v_player.team_id IS NOT NULL THEN
    SELECT COALESCE(MAX(component_size), 1) INTO v_corridor_max
    FROM (
      SELECT COUNT(*) AS component_size
      FROM base_ownership
      WHERE team_id = v_player.team_id
      GROUP BY team_id
    ) sub;
  END IF;

  -- Battle stats
  v_battle_wins := COALESCE(v_player.battle_wins, 0);
  v_battle_losses := COALESCE(v_player.battle_losses, 0);

  -- Trophy count
  SELECT COUNT(*) INTO v_trophy_count FROM trophies WHERE player_id = p_player_id;

  -- Visit count (unique bases visited)
  SELECT COUNT(DISTINCT base_id) INTO v_visit_count
  FROM visit_bonuses WHERE player_id = p_player_id;

  -- Revenge count: captures where the player retook a base that was taken from them
  SELECT COUNT(*) INTO v_revenge_count
  FROM capture_events ce
  WHERE ce.attacker_id = p_player_id
    AND ce.outcome = 'success'
    AND EXISTS (
      SELECT 1 FROM capture_events prev
      WHERE prev.base_id = ce.base_id
        AND prev.outcome = 'success'
        AND prev.attacker_id != p_player_id
        AND prev.started_at < ce.started_at
        AND prev.started_at > ce.started_at - INTERVAL '7 days'
    );

  -- KotH captures: captures on King of the Hill bases
  SELECT COUNT(*) INTO v_koth_captures
  FROM capture_events ce
  WHERE ce.attacker_id = p_player_id
    AND ce.outcome = 'success'
    AND EXISTS (
      SELECT 1 FROM koth_bases kb
      JOIN seasons s ON s.id = kb.season_id AND s.ended_at IS NULL
      WHERE kb.base_id = ce.base_id
    );

  -- ── Evaluate each sticker ─────────────────────────────────────────────────

  -- Capture milestones
  IF v_capture_count >= 1   THEN v_new_stickers := v_new_stickers || 's01'::text; END IF;
  IF v_capture_count >= 5   THEN v_new_stickers := v_new_stickers || 's02'::text; END IF;
  IF v_capture_count >= 10  THEN v_new_stickers := v_new_stickers || 's03'::text; END IF;
  IF v_capture_count >= 25  THEN v_new_stickers := v_new_stickers || 's04'::text; END IF;
  IF v_capture_count >= 50  THEN v_new_stickers := v_new_stickers || 's05'::text; END IF;
  IF v_capture_count >= 100 THEN v_new_stickers := v_new_stickers || 's06'::text; END IF;
  IF v_capture_count >= 500 THEN v_new_stickers := v_new_stickers || 's07'::text; END IF;

  -- Walking milestones
  IF v_distance_km >= 1   THEN v_new_stickers := v_new_stickers || 's08'::text; END IF;
  IF v_distance_km >= 5   THEN v_new_stickers := v_new_stickers || 's09'::text; END IF;
  IF v_distance_km >= 10  THEN v_new_stickers := v_new_stickers || 's10'::text; END IF;
  IF v_distance_km >= 42  THEN v_new_stickers := v_new_stickers || 's11'::text; END IF;
  IF v_distance_km >= 100 THEN v_new_stickers := v_new_stickers || 's12'::text; END IF;

  -- Streak & defense
  IF v_fortify_count >= 1  THEN v_new_stickers := v_new_stickers || 's13'::text; END IF;
  IF v_fortify_count >= 10 THEN v_new_stickers := v_new_stickers || 's14'::text; END IF;
  IF v_max_streak >= 7     THEN v_new_stickers := v_new_stickers || 's15'::text; END IF;
  IF v_max_streak >= 30    THEN v_new_stickers := v_new_stickers || 's16'::text; END IF;

  -- Team & social
  IF v_player.team_id IS NOT NULL THEN v_new_stickers := v_new_stickers || 's17'::text; END IF;
  IF v_friend_count >= 5          THEN v_new_stickers := v_new_stickers || 's20'::text; END IF;
  IF v_team_size >= 5             THEN v_new_stickers := v_new_stickers || 's19'::text; END IF;

  -- Territory
  IF v_revenge_count >= 1  THEN v_new_stickers := v_new_stickers || 's24'::text; END IF;
  IF v_koth_captures >= 1  THEN v_new_stickers := v_new_stickers || 's27'::text; END IF;

  -- Season & competition
  IF v_trophy_count >= 1   THEN v_new_stickers := v_new_stickers || 's29'::text; END IF;
  IF v_battle_wins >= 1    THEN v_new_stickers := v_new_stickers || 's31'::text; END IF;
  IF v_battle_wins >= 10 AND v_battle_losses = 0
                           THEN v_new_stickers := v_new_stickers || 's32'::text; END IF;

  -- Visits (s33 AND s34)
  IF v_visit_count >= 1    THEN v_new_stickers := v_new_stickers || 's33'::text; END IF;
  IF v_visit_count >= 10   THEN v_new_stickers := v_new_stickers || 's34'::text; END IF;

  -- Premium
  IF v_player.is_premium   THEN v_new_stickers := v_new_stickers || 's37'::text; END IF;

  -- ── Insert newly earned (skip duplicates via ON CONFLICT) ─────────────────
  DECLARE
    v_actually_new TEXT[] := '{}';
    v_sid TEXT;
  BEGIN
    FOREACH v_sid IN ARRAY v_new_stickers LOOP
      INSERT INTO player_stickers (player_id, sticker_id)
      VALUES (p_player_id, v_sid)
      ON CONFLICT (player_id, sticker_id) DO NOTHING;

      IF FOUND THEN
        v_actually_new := v_actually_new || v_sid;
      END IF;
    END LOOP;

    RETURN to_json(v_actually_new);
  END;
END;
$$;


-- ─────────────────────────────────────────────────────────────────────────────
-- 2. Add walking stickers to backend catalog alignment
--    (s08-s12 exist in RPC but not in backend STICKER_CATALOG — add them here
--     so the RPC result is meaningful; backend catalog update is a code change)
-- ─────────────────────────────────────────────────────────────────────────────
-- No SQL needed — this is tracked in the backend Python code fix below.


-- ─────────────────────────────────────────────────────────────────────────────
-- 3. Battle FK: prevent orphaned battles when player deletes account
-- ─────────────────────────────────────────────────────────────────────────────

ALTER TABLE season_battles
  DROP CONSTRAINT IF EXISTS season_battles_challenger_id_fkey,
  ADD CONSTRAINT season_battles_challenger_id_fkey
    FOREIGN KEY (challenger_id) REFERENCES players(id) ON DELETE SET NULL;

ALTER TABLE season_battles
  DROP CONSTRAINT IF EXISTS season_battles_challenged_id_fkey,
  ADD CONSTRAINT season_battles_challenged_id_fkey
    FOREIGN KEY (challenged_id) REFERENCES players(id) ON DELETE SET NULL;

-- challenger_id and challenged_id must be nullable for SET NULL to work
ALTER TABLE season_battles ALTER COLUMN challenger_id DROP NOT NULL;
ALTER TABLE season_battles ALTER COLUMN challenged_id DROP NOT NULL;


-- ─────────────────────────────────────────────────────────────────────────────
-- 4. Season reset: city-aware (run at each city's local midnight on the 1st)
--    The cron fires hourly; the function checks each city's local time.
-- ─────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION run_season_reset()
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
  v_city RECORD;
  v_new_season_id UUID;
  v_local_now TIMESTAMPTZ;
  v_local_day INT;
  v_local_hour INT;
BEGIN
  FOR v_city IN
    SELECT c.id AS city_id, c.timezone
    FROM cities c
  LOOP
    -- Compute local time for this city
    v_local_now  := NOW() AT TIME ZONE COALESCE(v_city.timezone, 'UTC');
    v_local_day  := EXTRACT(DAY FROM v_local_now)::INT;
    v_local_hour := EXTRACT(HOUR FROM v_local_now)::INT;

    -- Only reset on the 1st of the month, during the midnight hour (00:xx)
    IF v_local_day != 1 OR v_local_hour != 0 THEN
      CONTINUE;
    END IF;

    -- Check if we already have an active (unended) season that started today
    -- This prevents double-reset if the hourly cron fires twice in the same hour
    IF EXISTS (
      SELECT 1 FROM seasons
      WHERE city_id = v_city.city_id
        AND ended_at IS NULL
        AND started_at > NOW() - INTERVAL '2 hours'
    ) THEN
      CONTINUE;
    END IF;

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
    PERFORM compute_season_awards(
      (SELECT id FROM seasons WHERE city_id = v_city.city_id AND ended_at IS NOT NULL ORDER BY ended_at DESC LIMIT 1),
      v_city.city_id
    );

    -- Award trophies to top team (district champions)
    INSERT INTO trophies (player_id, team_id, type, season_id)
    SELECT p.id, t.id, 'district_champions',
      (SELECT id FROM seasons WHERE city_id = v_city.city_id AND ended_at IS NOT NULL ORDER BY ended_at DESC LIMIT 1)
    FROM teams t
    JOIN players p ON p.team_id = t.id
    WHERE t.city_id = v_city.city_id
      AND t.season_points = (
        SELECT MAX(season_points) FROM teams WHERE city_id = v_city.city_id AND season_points > 0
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

    -- Complete active battles for this month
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
    WHERE base_id IN (SELECT id FROM bases WHERE city_id = v_city.city_id OR city_id IS NULL);

  END LOOP;
END;
$$;

-- Re-schedule the cron to run hourly (was monthly at UTC midnight).
-- The function itself checks each city's local time.
SELECT cron.unschedule('season-reset');
SELECT cron.schedule('season-reset', '0 * * * *', 'SELECT run_season_reset()');


-- ─────────────────────────────────────────────────────────────────────────────
-- 5. Drop orphaned corridor_mult() function from migration 045
-- ─────────────────────────────────────────────────────────────────────────────

DROP FUNCTION IF EXISTS corridor_mult(INT);


-- ─────────────────────────────────────────────────────────────────────────────
-- 6. Cap consecutive_days at 7 in update_strongholds (no gameplay benefit beyond 7)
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
    -- Increment consecutive_days for ALL held bases, capped at 7
    UPDATE base_ownership bo
    SET consecutive_days = LEAST(consecutive_days + 1, 7)
    FROM bases b
    WHERE bo.base_id = b.id
      AND (b.city_id = v_city.id OR b.city_id IS NULL)
      AND bo.captured_by IS NOT NULL;

    -- Promote to stronghold at day 7 + insert notification
    FOR v_base IN
      SELECT bo.base_id, bo.captured_by, b.name AS base_name, bo.team_id
      FROM base_ownership bo
      JOIN bases b ON b.id = bo.base_id
      WHERE (b.city_id = v_city.id OR b.city_id IS NULL)
        AND bo.consecutive_days >= 7
        AND bo.is_stronghold = FALSE
        AND bo.captured_by IS NOT NULL
    LOOP
      UPDATE base_ownership
      SET is_stronghold = TRUE
      WHERE base_id = v_base.base_id;

      INSERT INTO notifications (player_id, type, title, body, data)
      VALUES (
        v_base.captured_by,
        'general',
        'Stronghold Achieved!',
        v_base.base_name || ' is now a Stronghold!',
        jsonb_build_object('base_id', v_base.base_id, 'base_name', v_base.base_name)
      );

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
