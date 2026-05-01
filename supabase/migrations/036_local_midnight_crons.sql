-- Migration: 036
-- Description: City-aware midnight processing — works for any timezone, any city.
--
-- Problem: midnight_bonus_tick() and update_strongholds() previously ran at 00:00 UTC,
-- which is 16:00 PST / 17:00 PDT — mid-afternoon for Palo Alto players.
-- "Locked until midnight" was expiring at 4pm local time.
--
-- Solution: both functions now run HOURLY and self-select only cities where
-- the current UTC moment corresponds to local midnight (hour = 0). This means:
--   - Palo Alto (America/Los_Angeles, UTC-8 in winter) → fires at 08:00 UTC
--   - Paris (Europe/Paris, UTC+1 in winter)            → fires at 23:00 UTC
--   - Tokyo (Asia/Tokyo, UTC+9)                        → fires at 15:00 UTC
-- Adding a new city requires no cron changes — just set its timezone in the cities table.
-- DST is handled automatically by AT TIME ZONE.


-- ─────────────────────────────────────────────────────────────────────────────
-- 1. City-aware midnight_bonus_tick
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION midnight_bonus_tick()
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
  v_city    RECORD;
  yesterday DATE;
BEGIN
  FOR v_city IN
    SELECT id, timezone
    FROM cities
    WHERE EXTRACT(HOUR FROM (NOW() AT TIME ZONE timezone)) = 0
  LOOP
    yesterday := (NOW() AT TIME ZONE v_city.timezone)::DATE - INTERVAL '1 day';

    -- Reset bonus for bases whose bonus was claimed yesterday
    UPDATE base_ownership bo
    SET capture_bonus_pts = 50
    FROM bases b
    WHERE bo.base_id = b.id
      AND b.city_id  = v_city.id
      AND bo.bonus_claimed_date = yesterday;

    -- Increment bonus for held bases not recaptured yesterday.
    -- Fortification does NOT freeze the rise.
    -- Neutral bases (captured_by IS NULL) never rise.
    UPDATE base_ownership bo
    SET capture_bonus_pts = capture_bonus_pts + 10
    FROM bases b
    WHERE bo.base_id = b.id
      AND b.city_id  = v_city.id
      AND bo.captured_by IS NOT NULL
      AND (bo.bonus_claimed_date IS NULL OR bo.bonus_claimed_date < yesterday);

    -- Clear daily flags so the new local day starts fresh
    UPDATE base_ownership bo
    SET bonus_claimed_date = NULL,
        fortified_until    = NULL
    FROM bases b
    WHERE bo.base_id = b.id
      AND b.city_id  = v_city.id;

  END LOOP;
END;
$$;


-- ─────────────────────────────────────────────────────────────────────────────
-- 2. City-aware update_strongholds
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION update_strongholds()
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
  v_city RECORD;
BEGIN
  FOR v_city IN
    SELECT id, timezone
    FROM cities
    WHERE EXTRACT(HOUR FROM (NOW() AT TIME ZONE timezone)) = 0
  LOOP
    -- Increment consecutive days for all team-held bases in this city
    UPDATE base_ownership bo
    SET consecutive_days = consecutive_days + 1
    FROM bases b
    WHERE bo.base_id = b.id
      AND b.city_id  = v_city.id
      AND bo.team_id IS NOT NULL;

    -- Promote to stronghold after 7 consecutive days
    UPDATE base_ownership bo
    SET is_stronghold = TRUE
    FROM bases b
    WHERE bo.base_id = b.id
      AND b.city_id  = v_city.id
      AND bo.team_id IS NOT NULL
      AND bo.consecutive_days >= 7
      AND bo.is_stronghold = FALSE;

  END LOOP;
END;
$$;


-- ─────────────────────────────────────────────────────────────────────────────
-- 3. Reschedule both crons from daily-at-UTC-midnight to every hour
-- ─────────────────────────────────────────────────────────────────────────────
SELECT cron.unschedule('midnight-bonus-tick');
SELECT cron.schedule('midnight-bonus-tick', '0 * * * *', 'SELECT midnight_bonus_tick()');

SELECT cron.unschedule('update-strongholds');
SELECT cron.schedule('update-strongholds', '0 * * * *', 'SELECT update_strongholds()');
