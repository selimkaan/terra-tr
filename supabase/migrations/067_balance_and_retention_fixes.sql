-- 067: Balance + retention fixes (from full-project audit).
--
-- 1. CRITICAL: since migration 054, team_corridor_multipliers() and
--    solo_corridor_multipliers() only emit rows for corridor components of
--    size >= 2. run_passive_tick() (057) and the leaderboard pts/hr views
--    derive points EXCLUSIVELY from those rows, so any isolated base earns
--    ZERO passive points — hitting brand-new players (first base) hardest.
--    Fix: emit singleton components with multiplier 1.0, like pre-054.
--
-- 2. The rising capture bonus (+10/day, midnight_bonus_tick) was uncapped.
--    A base held 30 days = 350 pts, and lucky bases multiply that by 3 —
--    lottery captures worth ~1,100 pts swamp the economy. Cap at 150.
--    Also: the tick filtered ON b.city_id = city, so globally generated
--    bases (city_id IS NULL) never rose, never reset. Add a UTC-midnight
--    pass for them.
--
-- 3. The monthly season reset ("the retention engine") fired silently: no
--    notification, no champion announcement. Players opened the app on the
--    1st to an unexplained empty map. Add announce_new_season() on a cron.

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. Corridor multipliers — singletons earn ×1.0
-- ─────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION team_corridor_multipliers(p_city_id TEXT)
RETURNS TABLE (team_id UUID, base_id TEXT, corridor_size INT, multiplier NUMERIC)
LANGUAGE plpgsql STABLE AS $$
DECLARE
  v_team_id   UUID;
  v_all_ids   TEXT[];
  v_visited   TEXT[];
  v_queue     TEXT[];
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
      AND (b.city_id = p_city_id OR b.city_id IS NULL)
      AND b.status  = 'approved'
  LOOP
    SELECT ARRAY_AGG(bo.base_id::TEXT) INTO v_all_ids
    FROM base_ownership bo
    JOIN bases b ON b.id = bo.base_id
    WHERE bo.team_id = v_team_id
      AND (b.city_id = p_city_id OR b.city_id IS NULL)
      AND b.status   = 'approved';

    v_visited := '{}';
    FOREACH v_bid IN ARRAY v_all_ids LOOP
      IF v_bid = ANY(v_visited) THEN CONTINUE; END IF;
      v_queue   := ARRAY[v_bid];
      v_size    := 0;
      WHILE array_length(v_queue, 1) > 0 LOOP
        v_bid   := v_queue[1];
        v_queue := v_queue[2:];
        IF v_bid = ANY(v_visited) THEN CONTINUE; END IF;
        v_visited := v_visited || v_bid;
        v_size    := v_size + 1;
        FOR v_nb IN
          SELECT bo2.base_id::TEXT AS nb_id
          FROM base_ownership bo2
          JOIN bases b2 ON b2.id = bo2.base_id
          WHERE bo2.team_id = v_team_id
            AND bo2.base_id != v_bid
            AND b2.status = 'approved'
            AND ST_DWithin(
              b2.location,
              (SELECT location FROM bases WHERE id = v_bid),
              1000
            )
        LOOP
          IF NOT (v_nb.nb_id = ANY(v_visited)) THEN
            v_queue := v_queue || v_nb.nb_id;
          END IF;
        END LOOP;
      END LOOP;
      -- Singletons earn base rate (×1.0); corridors earn the buffed tiers.
      v_mult := CASE
        WHEN v_size >= 5 THEN 2.00
        WHEN v_size  = 4 THEN 1.75
        WHEN v_size  = 3 THEN 1.50
        WHEN v_size  = 2 THEN 1.25
        ELSE 1.00
      END;
      FOREACH v_bid IN ARRAY v_visited[array_length(v_visited,1)-v_size+1:] LOOP
        team_id       := v_team_id;
        base_id       := v_bid;
        corridor_size := v_size;
        multiplier    := v_mult;
        RETURN NEXT;
      END LOOP;
    END LOOP;
  END LOOP;
END;
$$;


CREATE OR REPLACE FUNCTION solo_corridor_multipliers(p_city_id TEXT)
RETURNS TABLE (player_id UUID, base_id TEXT, corridor_size INT, multiplier NUMERIC)
LANGUAGE plpgsql STABLE AS $$
DECLARE
  v_player_id UUID;
  v_all_ids   TEXT[];
  v_visited   TEXT[];
  v_queue     TEXT[];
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
      AND (b.city_id = p_city_id OR b.city_id IS NULL)
      AND b.status  = 'approved'
  LOOP
    SELECT ARRAY_AGG(bo.base_id::TEXT) INTO v_all_ids
    FROM base_ownership bo
    JOIN bases b ON b.id = bo.base_id
    WHERE bo.team_id     IS NULL
      AND bo.captured_by  = v_player_id
      AND (b.city_id = p_city_id OR b.city_id IS NULL)
      AND b.status        = 'approved';

    v_visited := '{}';
    FOREACH v_bid IN ARRAY v_all_ids LOOP
      IF v_bid = ANY(v_visited) THEN CONTINUE; END IF;
      v_queue   := ARRAY[v_bid];
      v_size    := 0;
      WHILE array_length(v_queue, 1) > 0 LOOP
        v_bid   := v_queue[1];
        v_queue := v_queue[2:];
        IF v_bid = ANY(v_visited) THEN CONTINUE; END IF;
        v_visited := v_visited || v_bid;
        v_size    := v_size + 1;
        FOR v_nb IN
          SELECT bo2.base_id::TEXT AS nb_id
          FROM base_ownership bo2
          JOIN bases b2 ON b2.id = bo2.base_id
          WHERE bo2.team_id    IS NULL
            AND bo2.captured_by = v_player_id
            AND bo2.base_id    != v_bid
            AND b2.status       = 'approved'
            AND ST_DWithin(
              b2.location,
              (SELECT location FROM bases WHERE id = v_bid),
              1000
            )
        LOOP
          IF NOT (v_nb.nb_id = ANY(v_visited)) THEN
            v_queue := v_queue || v_nb.nb_id;
          END IF;
        END LOOP;
      END LOOP;
      -- Singletons earn base rate (×1.0); corridors earn the buffed tiers.
      v_mult := CASE
        WHEN v_size >= 5 THEN 2.00
        WHEN v_size  = 4 THEN 1.75
        WHEN v_size  = 3 THEN 1.50
        WHEN v_size  = 2 THEN 1.25
        ELSE 1.00
      END;
      FOREACH v_bid IN ARRAY v_visited[array_length(v_visited,1)-v_size+1:] LOOP
        player_id     := v_player_id;
        base_id       := v_bid;
        corridor_size := v_size;
        multiplier    := v_mult;
        RETURN NEXT;
      END LOOP;
    END LOOP;
  END LOOP;
END;
$$;


-- ─────────────────────────────────────────────────────────────────────────────
-- 2. midnight_bonus_tick — cap rising bonus at 150; include global bases
-- ─────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION midnight_bonus_tick()
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
  v_city RECORD;
  v_yesterday DATE;
  v_today DATE;
  RISING_CAP CONSTANT INT := 150;  -- max capture_bonus_pts a base can rise to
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

    -- Increment bonus for held bases NOT recaptured yesterday (capped)
    UPDATE base_ownership bo
    SET capture_bonus_pts = LEAST(capture_bonus_pts + 10, RISING_CAP)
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

  -- ── Globally generated bases (city_id IS NULL) — previously never processed,
  --    so their bonuses never rose and never reset. Swept once/day at UTC 00:xx.
  IF EXTRACT(HOUR FROM NOW() AT TIME ZONE 'UTC') = 0 THEN
    v_today := (NOW() AT TIME ZONE 'UTC')::DATE;
    v_yesterday := v_today - INTERVAL '1 day';

    UPDATE base_ownership bo
    SET capture_bonus_pts = 50
    FROM bases b
    WHERE bo.base_id = b.id AND b.city_id IS NULL
      AND bo.bonus_claimed_date = v_yesterday;

    UPDATE base_ownership bo
    SET capture_bonus_pts = LEAST(capture_bonus_pts + 10, RISING_CAP)
    FROM bases b
    WHERE bo.base_id = b.id AND b.city_id IS NULL
      AND bo.captured_by IS NOT NULL
      AND (bo.bonus_claimed_date IS NULL OR bo.bonus_claimed_date < v_yesterday);

    UPDATE base_ownership bo
    SET bonus_claimed_date = NULL,
        fortified_until = NULL
    FROM bases b
    WHERE bo.base_id = b.id AND b.city_id IS NULL
      AND (bo.fortified_until IS NOT NULL AND bo.fortified_until < v_today);
  END IF;
END;
$$;

-- One-time heal: pull any already-inflated bonuses back to the cap.
UPDATE base_ownership SET capture_bonus_pts = 150 WHERE capture_bonus_pts > 150;


-- ─────────────────────────────────────────────────────────────────────────────
-- 3. announce_new_season — in-app notifications after the monthly reset
-- ─────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION announce_new_season()
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
  v_season RECORD;
  v_prev   RECORD;
BEGIN
  -- Seasons opened in the last 2 hours = a reset just happened in that city.
  FOR v_season IN
    SELECT s.id, s.city_id, s.season_num
    FROM seasons s
    WHERE s.ended_at IS NULL
      AND s.started_at > NOW() - INTERVAL '2 hours'
      AND s.season_num > 1
  LOOP
    -- Idempotency: one announcement per season.
    IF EXISTS (
      SELECT 1 FROM notifications
      WHERE type = 'general' AND data->>'season_id' = v_season.id::TEXT
    ) THEN
      CONTINUE;
    END IF;

    -- City-wide "new season" notification.
    INSERT INTO notifications (player_id, type, title, body, data)
    SELECT p.id, 'general',
           'Season ' || v_season.season_num || ' has begun 🚩',
           'The map is reset — every base is neutral. Claim your territory before someone else does.',
           jsonb_build_object('season_id', v_season.id, 'event', 'season_start')
    FROM players p
    WHERE p.city_id = v_season.city_id;

    -- Champion congratulations for last season's trophy winners.
    SELECT id INTO v_prev
    FROM seasons
    WHERE city_id = v_season.city_id AND ended_at IS NOT NULL
    ORDER BY ended_at DESC LIMIT 1;

    IF v_prev.id IS NOT NULL THEN
      INSERT INTO notifications (player_id, type, title, body, data)
      SELECT t.player_id, 'season_award',
             'District Champions! 🏆',
             'Your team won last season. The trophy is on your profile forever.',
             jsonb_build_object('season_id', v_season.id, 'event', 'district_champions')
      FROM trophies t
      WHERE t.season_id = v_prev.id AND t.type = 'district_champions'
        AND t.player_id IS NOT NULL;
    END IF;
  END LOOP;
END;
$$;

-- Runs hourly at :15 — right after the hourly run_season_reset() at :00 has
-- opened new seasons for cities at local midnight on the 1st. Self-guarded, no-op
-- on all other days.
SELECT cron.unschedule('announce-new-season')
WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'announce-new-season');
SELECT cron.schedule('announce-new-season', '15 * * * *', 'SELECT announce_new_season()');


-- ─────────────────────────────────────────────────────────────────────────────
-- 4. Player daily streak — day-2-through-7 habit formation had no
--    representation. Piggybacks on the existing daily active bonus:
--    consecutive active days increment the streak, a missed day resets it.
--    Display-only (no point changes) — shown in the HUD and profile.
-- ─────────────────────────────────────────────────────────────────────────────

ALTER TABLE players ADD COLUMN IF NOT EXISTS daily_streak INT NOT NULL DEFAULT 0;

CREATE OR REPLACE FUNCTION award_daily_active_bonus(
  p_player_id UUID,
  p_team_id UUID,
  p_today DATE
) RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
  v_last DATE;
  DAILY_BONUS CONSTANT INT := 25;
BEGIN
  SELECT last_daily_bonus_date INTO v_last FROM players WHERE id = p_player_id;

  IF v_last IS NOT NULL AND v_last = p_today THEN
    RETURN 0;
  END IF;

  UPDATE players
  SET last_daily_bonus_date = p_today,
      daily_streak = CASE
        WHEN v_last = p_today - 1 THEN daily_streak + 1
        ELSE 1
      END,
      total_points = total_points + DAILY_BONUS,
      season_points = season_points + DAILY_BONUS,
      xp = xp + DAILY_BONUS
  WHERE id = p_player_id;

  IF p_team_id IS NOT NULL THEN
    UPDATE teams
    SET total_points = total_points + DAILY_BONUS,
        season_points = season_points + DAILY_BONUS
    WHERE id = p_team_id;
  END IF;

  RETURN DAILY_BONUS;
END;
$$;
