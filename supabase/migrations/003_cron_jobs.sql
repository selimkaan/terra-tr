-- Terra — Scheduled Jobs
-- Migration: 003
-- Description: pg_cron jobs for passive ticks, season resets, and cleanup

-- ─────────────────────────────────────────────────────────────────────────────
-- HOURLY PASSIVE POINT TICK
-- Awards 1 point per held base per hour; +10%/+20%/+35% corridor bonus
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION run_passive_tick()
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
  v_season_id UUID;
  r RECORD;
  base_count  INT;
  base_pts    INT;
  is_corridor BOOLEAN;
BEGIN
  -- Process each city
  FOR r IN SELECT DISTINCT city_id FROM bases WHERE status = 'approved' LOOP
    -- Get active season
    SELECT id INTO v_season_id
    FROM seasons
    WHERE city_id = r.city_id AND ended_at IS NULL
    ORDER BY season_num DESC LIMIT 1;

    -- For each team that owns at least one base in this city
    FOR r IN
      SELECT
        bo.team_id,
        COUNT(bo.base_id) AS held_count,
        b.city_id
      FROM base_ownership bo
      JOIN bases b ON b.id = bo.base_id
      WHERE bo.team_id IS NOT NULL
        AND b.city_id = r.city_id
        AND b.status = 'approved'
      GROUP BY bo.team_id, b.city_id
    LOOP
      -- Base point per held base = 1
      -- Corridor bonus applied per connected cluster (simplified: count-based)
      -- Full BFS corridor graph lives in the application layer;
      -- here we apply a simplified city-wide bonus based on total held count
      -- The app layer will refine this with actual spatial BFS on next tick.
      base_pts    := r.held_count;  -- 1 pt per base
      is_corridor := FALSE;

      -- Simplified corridor bonus: if team holds 2+ bases, apply bonus
      IF r.held_count >= 4 THEN
        base_pts    := ROUND(base_pts * 1.35);
        is_corridor := TRUE;
      ELSIF r.held_count >= 3 THEN
        base_pts    := ROUND(base_pts * 1.20);
        is_corridor := TRUE;
      ELSIF r.held_count >= 2 THEN
        base_pts    := ROUND(base_pts * 1.10);
        is_corridor := TRUE;
      END IF;

      -- Award points to team
      UPDATE teams
      SET total_points  = total_points + base_pts,
          season_points = season_points + base_pts
      WHERE id = r.team_id;

      -- Log the tick
      INSERT INTO passive_point_ticks (team_id, base_id, points, corridor, season_id)
      SELECT r.team_id, bo.base_id, 1, is_corridor, v_season_id
      FROM base_ownership bo
      JOIN bases b ON b.id = bo.base_id
      WHERE bo.team_id = r.team_id AND b.city_id = r.city_id;
    END LOOP;
  END LOOP;
END;
$$;

-- Schedule: every hour on the hour
SELECT cron.schedule('passive-tick', '0 * * * *', 'SELECT run_passive_tick()');

-- ─────────────────────────────────────────────────────────────────────────────
-- DAILY: reset capture tokens at 08:00 local time (UTC proxy: 16:00 UTC for PST)
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION reset_capture_tokens()
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  UPDATE players
  SET capture_tokens = 5,
      tokens_reset_at = CURRENT_DATE
  WHERE tokens_reset_at < CURRENT_DATE;
END;
$$;

SELECT cron.schedule('reset-capture-tokens', '0 16 * * *', 'SELECT reset_capture_tokens()');

-- ─────────────────────────────────────────────────────────────────────────────
-- DAILY: increment consecutive_days and set stronghold flag at midnight UTC
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION update_strongholds()
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  -- Increment consecutive days for currently owned bases
  UPDATE base_ownership
  SET consecutive_days = consecutive_days + 1
  WHERE team_id IS NOT NULL;

  -- Set stronghold if held 7+ consecutive days
  UPDATE base_ownership
  SET is_stronghold = TRUE
  WHERE team_id IS NOT NULL AND consecutive_days >= 7 AND is_stronghold = FALSE;
END;
$$;

SELECT cron.schedule('update-strongholds', '0 0 * * *', 'SELECT update_strongholds()');

-- ─────────────────────────────────────────────────────────────────────────────
-- DAILY: expire captures started before 20:00 cutoff that never completed
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION expire_capture_sessions()
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  UPDATE capture_sessions
  SET status = 'expired'
  WHERE status = 'active'
    AND (
      -- Stale heartbeat (no update in 10 minutes)
      last_heartbeat_at < NOW() - INTERVAL '10 minutes'
      -- OR started before today (crossed midnight)
      OR started_at::DATE < CURRENT_DATE
    );
END;
$$;

SELECT cron.schedule('expire-captures', '*/5 * * * *', 'SELECT expire_capture_sessions()');

-- ─────────────────────────────────────────────────────────────────────────────
-- MONTHLY: season reset on 1st of month at 00:00 UTC
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION run_season_reset()
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
  v_city RECORD;
  v_season seasons;
  v_team_winner teams;
  v_per_capita_winner RECORD;
BEGIN
  FOR v_city IN SELECT DISTINCT city_id FROM seasons WHERE ended_at IS NULL LOOP
    -- Get current season
    SELECT * INTO v_season
    FROM seasons
    WHERE city_id = v_city.city_id AND ended_at IS NULL
    ORDER BY season_num DESC LIMIT 1;

    -- Award District Champions trophy (team with most season_points)
    SELECT * INTO v_team_winner
    FROM teams
    WHERE city_id = v_city.city_id
    ORDER BY season_points DESC LIMIT 1;

    IF v_team_winner.id IS NOT NULL THEN
      INSERT INTO trophies (season_id, team_id, type)
      VALUES (v_season.id, v_team_winner.id, 'district_champions');
    END IF;

    -- Award Most Efficient trophy (player with highest per-capita points on winning team)
    SELECT p.id AS player_id INTO v_per_capita_winner
    FROM players p
    WHERE p.team_id = v_team_winner.id
    ORDER BY p.season_points DESC LIMIT 1;

    IF v_per_capita_winner.player_id IS NOT NULL THEN
      INSERT INTO trophies (season_id, player_id, type)
      VALUES (v_season.id, v_per_capita_winner.player_id, 'most_efficient');
    END IF;

    -- Close the season
    UPDATE seasons SET ended_at = NOW() WHERE id = v_season.id;

    -- Open new season
    INSERT INTO seasons (city_id, season_num, started_at)
    VALUES (v_city.city_id, v_season.season_num + 1, NOW());

    -- Reset season_points (XP and total_points never reset)
    UPDATE teams  SET season_points = 0 WHERE city_id = v_city.city_id;
    UPDATE players SET season_points = 0
    WHERE city_id = v_city.city_id;

    -- Reset base ownership for new season (bases go neutral)
    UPDATE base_ownership
    SET team_id = NULL,
        captured_by = NULL,
        captured_at = NULL,
        lock_expires_at = NULL,
        consecutive_days = 0,
        is_stronghold = FALSE,
        season_id = (SELECT id FROM seasons WHERE city_id = v_city.city_id AND ended_at IS NULL ORDER BY season_num DESC LIMIT 1)
    WHERE base_id IN (SELECT id FROM bases WHERE city_id = v_city.city_id);
  END LOOP;
END;
$$;

SELECT cron.schedule('season-reset', '0 0 1 * *', 'SELECT run_season_reset()');
