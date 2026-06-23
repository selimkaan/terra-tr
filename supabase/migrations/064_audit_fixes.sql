-- 064: Audit fixes — global base reset, missing indexes, retention policies.
--
-- 1. Fix run_season_reset(): global bases (city_id IS NULL) were reset once per
--    city inside the per-city loop, causing up to 24 resets per month.
--    Fix: strip OR city_id IS NULL from the loop; reset global bases once after.
-- 2. Add three missing indexes: team_chat_messages(player_id),
--    capture_events(started_at DESC), visit_bonuses(visit_date).
-- 3. Add retention purge functions for visit_bonuses (>12 months) and
--    notifications (read >30 days, all >90 days). Scheduled Sunday 05:30 UTC.


-- ─────────────────────────────────────────────────────────────────────────────
-- 1. Fix run_season_reset() — global base over-reset
-- ─────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION run_season_reset()
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
  v_city            RECORD;
  v_new_season_id   UUID;
  v_local_now       TIMESTAMPTZ;
  v_local_day       INT;
  v_local_hour      INT;
  v_any_reset       BOOLEAN := FALSE;
  v_global_season   UUID;
BEGIN
  FOR v_city IN
    SELECT c.id AS city_id, c.timezone
    FROM cities c
  LOOP
    v_local_now  := NOW() AT TIME ZONE COALESCE(v_city.timezone, 'UTC');
    v_local_day  := EXTRACT(DAY FROM v_local_now)::INT;
    v_local_hour := EXTRACT(HOUR FROM v_local_now)::INT;

    IF v_local_day != 1 OR v_local_hour != 0 THEN
      CONTINUE;
    END IF;

    -- Idempotency guard: skip if a new season was already opened within 2 hours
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

    -- Open new season
    INSERT INTO seasons (city_id, season_num, started_at)
    SELECT v_city.city_id, COALESCE(MAX(season_num), 0) + 1, NOW()
    FROM seasons WHERE city_id = v_city.city_id
    RETURNING id INTO v_new_season_id;

    -- Compute season awards
    PERFORM compute_season_awards(
      (SELECT id FROM seasons
       WHERE city_id = v_city.city_id AND ended_at IS NOT NULL
       ORDER BY ended_at DESC LIMIT 1),
      v_city.city_id
    );

    -- Award District Champions trophies
    INSERT INTO trophies (player_id, team_id, type, season_id)
    SELECT p.id, t.id, 'district_champions',
      (SELECT id FROM seasons
       WHERE city_id = v_city.city_id AND ended_at IS NOT NULL
       ORDER BY ended_at DESC LIMIT 1)
    FROM teams t
    JOIN players p ON p.team_id = t.id
    WHERE t.city_id = v_city.city_id
      AND t.season_points = (
        SELECT MAX(season_points) FROM teams
        WHERE city_id = v_city.city_id AND season_points > 0
      )
    ON CONFLICT DO NOTHING;

    -- Reset player and team season points
    UPDATE players SET season_points = 0 WHERE city_id = v_city.city_id;
    UPDATE teams   SET season_points = 0 WHERE city_id = v_city.city_id;

    -- Complete active battles for this month
    UPDATE season_battles
    SET status = 'completed'
    WHERE status = 'active'
      AND season_year  = EXTRACT(YEAR  FROM NOW())::INT
      AND season_month = EXTRACT(MONTH FROM NOW())::INT;

    -- Reset city-specific base ownership ONLY (global bases handled below)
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
    WHERE base_id IN (
      SELECT id FROM bases WHERE city_id = v_city.city_id
    );

    v_any_reset := TRUE;
  END LOOP;

  -- ── Global base reset (city_id IS NULL) — runs at most once per month ──
  IF v_any_reset THEN
    -- Guard: only if global bases haven't already been stamped this month
    IF NOT EXISTS (
      SELECT 1
      FROM base_ownership bo
      JOIN bases b ON b.id = bo.base_id
      JOIN seasons s ON s.id = bo.season_id
      WHERE b.city_id IS NULL
        AND s.started_at >= date_trunc('month', NOW())
    ) THEN
      -- Use the most recently opened season as the stamp for global bases
      SELECT id INTO v_global_season
      FROM seasons
      WHERE ended_at IS NULL
      ORDER BY started_at DESC
      LIMIT 1;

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
          season_id          = v_global_season
      WHERE base_id IN (
        SELECT id FROM bases WHERE city_id IS NULL
      );
    END IF;
  END IF;
END;
$$;


-- ─────────────────────────────────────────────────────────────────────────────
-- 2. Missing indexes
-- ─────────────────────────────────────────────────────────────────────────────

CREATE INDEX IF NOT EXISTS idx_team_chat_player
  ON team_chat_messages(player_id)
  WHERE player_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_capture_events_started_at
  ON capture_events(started_at DESC);

CREATE INDEX IF NOT EXISTS idx_visit_bonuses_visit_date
  ON visit_bonuses(visit_date);


-- ─────────────────────────────────────────────────────────────────────────────
-- 3. Retention policies for unbounded tables
-- ─────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION purge_old_visit_bonuses()
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM visit_bonuses
  WHERE awarded_at < NOW() - INTERVAL '12 months';
END;
$$;

CREATE OR REPLACE FUNCTION purge_old_notifications()
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM notifications
  WHERE read = TRUE AND created_at < NOW() - INTERVAL '30 days';

  DELETE FROM notifications
  WHERE created_at < NOW() - INTERVAL '90 days';
END;
$$;

-- Safe cron scheduling (exception-safe unschedule)
DO $$ BEGIN PERFORM cron.unschedule('purge-visit-bonuses'); EXCEPTION WHEN OTHERS THEN NULL; END $$;
DO $$ BEGIN PERFORM cron.unschedule('purge-notifications');  EXCEPTION WHEN OTHERS THEN NULL; END $$;
SELECT cron.schedule('purge-visit-bonuses', '30 5 * * 0', 'SELECT purge_old_visit_bonuses()');
SELECT cron.schedule('purge-notifications',  '30 5 * * 0', 'SELECT purge_old_notifications()');
