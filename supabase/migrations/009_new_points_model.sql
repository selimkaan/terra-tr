-- Migration: 009
-- Description: New points model — capture bonus, fortification, daily bonus tick.
--
-- Rules implemented:
--   1. capture_bonus_pts  rises +10/day while a base goes un-captured and un-fortified
--   2. Only the FIRST capturer of the day earns the bonus; later capturers get 0
--   3. Teammates cannot capture each other's bases (enforced in app layer)
--   4. Owner or teammate can FORTIFY a base:
--        - Blocks all captures that day
--        - Freezes the bonus (won't rise tonight)
--        - Fortifying a teammate's base awards +20 pts to the fortifier
--   5. Hourly passive tick awards +1 pt/hr per base held (teams + solo players)
--   6. No daily ownership reset — bases persist until captured or season reset

-- ─────────────────────────────────────────────────────────────────────────────
-- SCHEMA: new columns on base_ownership
-- ─────────────────────────────────────────────────────────────────────────────

ALTER TABLE base_ownership
  ADD COLUMN IF NOT EXISTS capture_bonus_pts  INT  NOT NULL DEFAULT 50,
  ADD COLUMN IF NOT EXISTS bonus_claimed_date DATE,
  ADD COLUMN IF NOT EXISTS fortified_until    DATE;

-- ─────────────────────────────────────────────────────────────────────────────
-- UPDATED RPC: bases_near_point — includes new ownership fields
-- ─────────────────────────────────────────────────────────────────────────────

DROP FUNCTION IF EXISTS bases_near_point(DOUBLE PRECISION, DOUBLE PRECISION, INT, TEXT);

CREATE OR REPLACE FUNCTION bases_near_point(
  p_lat      DOUBLE PRECISION,
  p_lon      DOUBLE PRECISION,
  p_radius_m INT,
  p_city_id  TEXT
)
RETURNS TABLE (
  id                TEXT,
  name              TEXT,
  type              TEXT,
  city_id           TEXT,
  lat               DOUBLE PRECISION,
  lon               DOUBLE PRECISION,
  team_id           UUID,
  team_name         TEXT,
  team_color        TEXT,
  is_stronghold     BOOLEAN,
  consecutive_days  INT,
  lock_expires_at   TIMESTAMPTZ,
  captured_by       UUID,
  capture_bonus_pts INT,
  bonus_claimed_date DATE,
  fortified_until   DATE
) LANGUAGE sql STABLE AS $$
  SELECT
    b.id, b.name, b.type, b.city_id,
    ST_Y(b.location::GEOMETRY)        AS lat,
    ST_X(b.location::GEOMETRY)        AS lon,
    bo.team_id,
    t.name                             AS team_name,
    COALESCE(t.color, p.color)         AS team_color,
    bo.is_stronghold,
    bo.consecutive_days,
    bo.lock_expires_at,
    bo.captured_by,
    COALESCE(bo.capture_bonus_pts, 50) AS capture_bonus_pts,
    bo.bonus_claimed_date,
    bo.fortified_until
  FROM bases b
  LEFT JOIN base_ownership bo ON bo.base_id = b.id
  LEFT JOIN teams   t ON t.id  = bo.team_id
  LEFT JOIN players p ON p.id  = bo.captured_by
  WHERE b.status    = 'approved'
    AND b.city_id   = p_city_id
    AND ST_DWithin(
      b.location,
      ST_MakePoint(p_lon, p_lat)::GEOGRAPHY,
      p_radius_m
    )
  ORDER BY ST_Distance(b.location, ST_MakePoint(p_lon, p_lat)::GEOGRAPHY);
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- UPDATED VIEW: bases_with_owner — used by capture endpoint
-- ─────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE VIEW bases_with_owner AS
SELECT
  b.id,
  b.name,
  b.type,
  b.city_id,
  ST_Y(b.location::GEOMETRY)        AS lat,
  ST_X(b.location::GEOMETRY)        AS lon,
  bo.team_id,
  t.name                             AS team_name,
  COALESCE(t.color, p.color)         AS team_color,
  bo.is_stronghold,
  bo.consecutive_days,
  bo.lock_expires_at,
  bo.captured_by,
  COALESCE(bo.capture_bonus_pts, 50) AS capture_bonus_pts,
  bo.bonus_claimed_date,
  bo.fortified_until
FROM bases b
LEFT JOIN base_ownership bo ON bo.base_id = b.id
LEFT JOIN teams   t ON t.id  = bo.team_id
LEFT JOIN players p ON p.id  = bo.captured_by
WHERE b.status = 'approved';

-- ─────────────────────────────────────────────────────────────────────────────
-- HOURLY PASSIVE TICK
-- +1 pt/hr per base held — teams AND solo players.
-- Teams get corridor bonus for holding multiple bases in same city.
-- ─────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION run_passive_tick()
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
  v_city      RECORD;
  v_team      RECORD;
  v_solo      RECORD;
  v_season_id UUID;
  base_pts    INT;
BEGIN
  FOR v_city IN SELECT DISTINCT city_id FROM bases WHERE status = 'approved' LOOP

    SELECT id INTO v_season_id
    FROM seasons
    WHERE city_id = v_city.city_id AND ended_at IS NULL
    ORDER BY season_num DESC LIMIT 1;

    -- ── Team tick ───────────────────────────────────────────────────────────
    FOR v_team IN
      SELECT bo.team_id, COUNT(bo.base_id) AS held_count
      FROM base_ownership bo
      JOIN bases b ON b.id = bo.base_id
      WHERE bo.team_id IS NOT NULL
        AND b.city_id  = v_city.city_id
        AND b.status   = 'approved'
      GROUP BY bo.team_id
    LOOP
      base_pts := v_team.held_count;
      -- Corridor bonus: reward geographic focus
      IF    v_team.held_count >= 4 THEN base_pts := ROUND(base_pts * 1.35);
      ELSIF v_team.held_count >= 3 THEN base_pts := ROUND(base_pts * 1.20);
      ELSIF v_team.held_count >= 2 THEN base_pts := ROUND(base_pts * 1.10);
      END IF;

      UPDATE teams
      SET total_points  = total_points  + base_pts,
          season_points = season_points + base_pts
      WHERE id = v_team.team_id;
    END LOOP;

    -- ── Solo player tick ────────────────────────────────────────────────────
    FOR v_solo IN
      SELECT bo.captured_by AS player_id, COUNT(bo.base_id) AS held_count
      FROM base_ownership bo
      JOIN bases b ON b.id = bo.base_id
      WHERE bo.team_id      IS NULL
        AND bo.captured_by  IS NOT NULL
        AND b.city_id = v_city.city_id
        AND b.status  = 'approved'
      GROUP BY bo.captured_by
    LOOP
      base_pts := v_solo.held_count;
      -- Same corridor bonus as teams — solo grinders earn it too
      IF    v_solo.held_count >= 4 THEN base_pts := ROUND(base_pts * 1.35);
      ELSIF v_solo.held_count >= 3 THEN base_pts := ROUND(base_pts * 1.20);
      ELSIF v_solo.held_count >= 2 THEN base_pts := ROUND(base_pts * 1.10);
      END IF;

      UPDATE players
      SET total_points  = total_points  + base_pts,
          season_points = season_points + base_pts,
          xp            = xp            + base_pts
      WHERE id = v_solo.player_id;
    END LOOP;

  END LOOP;
END;
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- MIDNIGHT BONUS TICK  (runs at 00:00 UTC)
--
-- At midnight going from day D → day D+1 (CURRENT_DATE is now D+1):
--   1. Reset bonus to 50 for bases captured yesterday (clean slate for tomorrow).
--   2. Increment +10 for bases NOT captured yesterday AND NOT fortified yesterday.
--      (Fortified bases are frozen; their bonus neither rises nor resets.)
--   3. Clear bonus_claimed_date and fortified_until for the new day.
-- ─────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION midnight_bonus_tick()
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
  yesterday DATE := CURRENT_DATE - INTERVAL '1 day';
BEGIN
  -- 1. Reset bonus for bases whose bonus was claimed yesterday
  UPDATE base_ownership
  SET capture_bonus_pts = 50
  WHERE bonus_claimed_date = yesterday;

  -- 2. Increment bonus for bases that were NOT captured and NOT fortified yesterday
  UPDATE base_ownership
  SET capture_bonus_pts = capture_bonus_pts + 10
  WHERE (bonus_claimed_date IS NULL OR bonus_claimed_date < yesterday)
    AND (fortified_until    IS NULL OR fortified_until    < yesterday);

  -- 3. Clear daily flags so the new day starts fresh
  UPDATE base_ownership
  SET bonus_claimed_date = NULL,
      fortified_until    = NULL;
END;
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- CRON JOBS
-- ─────────────────────────────────────────────────────────────────────────────

-- Remove obsolete jobs (session-based capture logic no longer exists)
SELECT cron.unschedule('expire-captures');
SELECT cron.unschedule('update-strongholds');

-- Schedule midnight bonus tick (replaces the old daily-base-reset)
SELECT cron.schedule('midnight-bonus-tick', '0 0 * * *', 'SELECT midnight_bonus_tick()');
