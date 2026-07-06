-- ============================================================================
-- Terra — Production deployment + reconciliation (prod-verified)
-- ============================================================================
-- Migrations 056, 066, 067, 068, 069 (this session's fixes) PLUS 070 (creates
-- the RPCs/table that prod was missing so visit points, team join/leave,
-- leaderboard pts/hr, titles, and stickers work again).
--
-- VERIFIED against live prod (kjdjwesbvtzennbqwhwo): every function signature
-- replaced already exists and matches; every column touched exists except the
-- two added (base_ownership.city_id, players.daily_streak); the diverged
-- peripheral tables (user_stickers/entries/profiles) are NOT referenced.
--
-- SAFETY: single transaction (all-or-nothing) + idempotent.
-- RUN: Supabase Dashboard (project "terra") -> SQL Editor -> paste -> Run.
-- Expect "Success. No rows returned."
-- ============================================================================

BEGIN;

-- Defensive guards (safe no-ops if absent):
DROP TRIGGER  IF EXISTS trg_base_ownership_city_id ON base_ownership;   -- 056 recreates
DROP FUNCTION IF EXISTS team_corridor_multipliers(TEXT);               -- 067 recreates (RETURNS TABLE)
DROP FUNCTION IF EXISTS solo_corridor_multipliers(TEXT);               -- 067 recreates (RETURNS TABLE)
DROP FUNCTION IF EXISTS compute_team_pts_per_hour(TEXT);               -- 070 recreates (RETURNS TABLE)
DROP FUNCTION IF EXISTS compute_player_pts_per_hour(TEXT);             -- 070 recreates (RETURNS TABLE)
DROP FUNCTION IF EXISTS compute_team_pts_per_hour_global();            -- 070 recreates (RETURNS TABLE)
DROP FUNCTION IF EXISTS compute_player_pts_per_hour_global();          -- 070 recreates (RETURNS TABLE)



-- ==================== 056_base_ownership_city_id.sql ====================

-- 056: Add city_id to base_ownership for Realtime subscription filtering.
--
-- Problem: Supabase Realtime can only filter on columns of the subscribed table.
-- base_ownership has no city_id — the city lives on the bases table via base_id.
-- Every client receives ALL ownership changes globally, causing 10k WebSocket
-- messages + 10k HTTP refetches per capture at scale.
--
-- Fix: Denormalize city_id onto base_ownership, keep it in sync via trigger,
-- then mobile can filter: { filter: "city_id=eq.palo-alto-ca" }.

-- 1. Add the column (nullable initially for backfill)
ALTER TABLE base_ownership ADD COLUMN IF NOT EXISTS city_id TEXT;

-- 2. Backfill from bases table
UPDATE base_ownership bo
SET city_id = b.city_id
FROM bases b
WHERE bo.base_id = b.id;

-- 3. Trigger to auto-populate city_id on INSERT (covers admin approve, seed scripts, tools)
CREATE OR REPLACE FUNCTION set_base_ownership_city_id()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city_id IS NULL THEN
    SELECT b.city_id INTO NEW.city_id
    FROM bases b WHERE b.id = NEW.base_id;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_base_ownership_city_id
  BEFORE INSERT ON base_ownership
  FOR EACH ROW EXECUTE FUNCTION set_base_ownership_city_id();

-- 4. Index for the Realtime filter and any city-scoped queries
CREATE INDEX IF NOT EXISTS idx_base_ownership_city_id ON base_ownership (city_id);


-- ==================== 066_reliable_base_generation.sql ====================

-- 066: Reliable base generation — pending claim state, failure retry, no permanent 'empty' on error.
--
-- Fixes the "finding bases does not work" bug:
--   1. Overpass rate-limits/errors used to mark a region 'empty' forever (for the
--      season), silently killing base generation in that cell. 'empty' is now
--      reserved for a genuine 0-feature response; API failures become 'failed'
--      and retry after a 5-minute cooldown.
--   2. There was no in-flight state, so every /v1/bases request re-spawned a
--      generator while one was already running. 'pending' + an atomic claim RPC
--      guarantee exactly one generator per cell.

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. Allow 'pending' status on regions
-- ─────────────────────────────────────────────────────────────────────────────

ALTER TABLE regions DROP CONSTRAINT IF EXISTS regions_status_check;
ALTER TABLE regions ADD CONSTRAINT regions_status_check
  CHECK (status IN ('pending', 'active', 'failed', 'empty'));

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. Atomic claim — returns TRUE for exactly one caller per (cell, season).
--    Stale rows are reclaimable: failed after 5 min, pending after 10 min
--    (a pending row older than that means the generator crashed).
-- ─────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION claim_region_generation(p_geohash TEXT)
RETURNS BOOLEAN LANGUAGE plpgsql AS $$
DECLARE
  v_season UUID;
  v_rows INT;
BEGIN
  SELECT id INTO v_season FROM seasons
  WHERE ended_at IS NULL
  ORDER BY started_at DESC LIMIT 1;
  IF v_season IS NULL THEN
    RETURN FALSE;
  END IF;

  DELETE FROM regions
  WHERE geohash = p_geohash AND season_id = v_season
    AND (   (status = 'failed'  AND generated_at < NOW() - INTERVAL '5 minutes')
         OR (status = 'pending' AND generated_at < NOW() - INTERVAL '10 minutes'));

  INSERT INTO regions (geohash, season_id, status, base_count, generated_at)
  VALUES (p_geohash, v_season, 'pending', 0, NOW())
  ON CONFLICT (geohash, season_id) DO NOTHING;

  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows > 0;
END;
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 3. region_needs_generation — in-flight pending suppresses regeneration;
--    failed suppresses only during its cooldown window.
-- ─────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION region_needs_generation(p_geohash TEXT)
RETURNS BOOLEAN LANGUAGE sql STABLE AS $$
  SELECT NOT EXISTS(
    SELECT 1 FROM regions r
    JOIN seasons s ON s.id = r.season_id AND s.ended_at IS NULL
    WHERE r.geohash = p_geohash
      AND (   r.status IN ('active', 'empty')
           OR (r.status = 'pending' AND r.generated_at >= NOW() - INTERVAL '10 minutes')
           OR (r.status = 'failed'  AND r.generated_at >= NOW() - INTERVAL '5 minutes'))
  );
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 4. Is a cell currently generating? (Used to show "Discovering bases..." to
--    players who did not trigger the generation themselves.)
-- ─────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION region_is_generating(p_geohash TEXT)
RETURNS BOOLEAN LANGUAGE sql STABLE AS $$
  SELECT EXISTS(
    SELECT 1 FROM regions r
    JOIN seasons s ON s.id = r.season_id AND s.ended_at IS NULL
    WHERE r.geohash = p_geohash
      AND r.status = 'pending'
      AND r.generated_at >= NOW() - INTERVAL '10 minutes'
  );
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 5. One-time heal: drop all 'empty' region records so cells that were
--    wrongly marked empty by past rate-limit errors regenerate on next visit.
--    Genuinely empty cells simply re-verify once (one cheap Overpass query).
-- ─────────────────────────────────────────────────────────────────────────────

DELETE FROM regions WHERE status = 'empty';


-- ==================== 067_balance_and_retention_fixes.sql ====================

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


-- ==================== 068_design_pillar_fixes.sql ====================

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


-- ==================== 069_realtime_publication_and_cleanup.sql ====================

-- 069: Make realtime publication membership explicit + retire duplicate cron.
--
-- 1. Mobile subscribes to postgres_changes on base_ownership (map refresh),
--    notifications (badge), and team_chat_messages (chat). Those tables must be
--    in the supabase_realtime publication — until now that was only ever done
--    in the dashboard, so a fresh environment would silently have no live
--    updates. Add them idempotently.
--
-- 2. visit_bonuses had two competing cleanup jobs: archive-visit-bonuses
--    (045, deletes >90 days, daily) and purge-visit-bonuses (064, deletes
--    >12 months, weekly). The 90-day job made the 12-month policy dead code.
--    Keep the 064 policy, retire the 045 job.

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. Realtime publication membership (idempotent)
-- ─────────────────────────────────────────────────────────────────────────────

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'base_ownership'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE base_ownership;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'notifications'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE notifications;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'team_chat_messages'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE team_chat_messages;
  END IF;
END;
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. Retire the duplicate visit_bonuses cleaner (064's 12-month policy wins)
-- ─────────────────────────────────────────────────────────────────────────────

DO $$ BEGIN PERFORM cron.unschedule('archive-visit-bonuses'); EXCEPTION WHEN OTHERS THEN NULL; END $$;


-- ==================== 070_prod_rpc_reconciliation.sql ====================

-- 070: Production RPC reconciliation.
--
-- Prod (kjdjwesbvtzennbqwhwo) was missing these functions/table that the
-- backend calls — so visit points, team join/leave, leaderboard pts/hr, title
-- eligibility, and stickers were all broken in production. Every object below
-- was verified compatible with prod's actual schema (columns/tables all exist).
-- Purely additive; no backend change needed (the backend already calls these).

-- ── player_stickers: earned stickers per player (definitions are in-app) ─────
CREATE TABLE IF NOT EXISTS player_stickers (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  player_id  UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  sticker_id TEXT NOT NULL,
  earned_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (player_id, sticker_id)
);
CREATE INDEX IF NOT EXISTS idx_player_stickers_player ON player_stickers(player_id);
ALTER TABLE player_stickers ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS player_stickers_self_read ON player_stickers;
CREATE POLICY player_stickers_self_read ON player_stickers FOR SELECT
  USING (player_id IN (SELECT id FROM players WHERE auth_id = auth.uid()));
DROP POLICY IF EXISTS player_stickers_service_all ON player_stickers;
CREATE POLICY player_stickers_service_all ON player_stickers FOR ALL
  USING (auth.role() = 'service_role');

-- ── get_player_longest_hold: undefined in repo; titles.py expects scalar int ─
CREATE OR REPLACE FUNCTION get_player_longest_hold(p_player_id UUID)
RETURNS INT LANGUAGE sql STABLE AS $$
  SELECT COALESCE(MAX(consecutive_days), 0)::INT
  FROM base_ownership WHERE captured_by = p_player_id;
$$;

-- ── increment_player_pts + decrement_team_member_count (from 044) ──────────
CREATE OR REPLACE FUNCTION increment_player_pts(p_player_id UUID, p_pts INT)
RETURNS VOID LANGUAGE sql AS $$
  UPDATE players
  SET total_points  = total_points  + p_pts,
      season_points = season_points + p_pts,
      xp            = xp            + p_pts,
      last_active_at = NOW()
  WHERE id = p_player_id;
$$;

CREATE OR REPLACE FUNCTION decrement_team_member_count(p_team_id UUID)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
  v_new_count INT;
BEGIN
  UPDATE teams
  SET member_count = GREATEST(member_count - 1, 0)
  WHERE id = p_team_id
  RETURNING member_count INTO v_new_count;
  RETURN v_new_count;
END;
$$;

-- ── increment_team_member_count (from 023) ────────────────────────────────
CREATE OR REPLACE FUNCTION increment_team_member_count(
  p_team_id   UUID,
  p_max_count INT
)
RETURNS SETOF teams LANGUAGE sql AS $$
  UPDATE teams
  SET member_count = member_count + 1
  WHERE id = p_team_id
    AND member_count < p_max_count
  RETURNING *;
$$;

-- ── compute_*_pts_per_hour (from 062) ─────────────────────────────────────
CREATE OR REPLACE FUNCTION compute_team_pts_per_hour(p_city_id TEXT)
RETURNS TABLE (r_team_id UUID, r_pts_per_hour NUMERIC)
LANGUAGE plpgsql STABLE AS $$
BEGIN
  RETURN QUERY
    SELECT
      m.team_id AS r_team_id,
      ROUND(SUM(
        m.multiplier * 2 + LEAST(bo.consecutive_days, 7)
      )::NUMERIC, 1) AS r_pts_per_hour
    FROM team_corridor_multipliers(p_city_id) m
    JOIN base_ownership bo ON bo.base_id = m.base_id
    GROUP BY m.team_id;
END;
$$;

CREATE OR REPLACE FUNCTION compute_player_pts_per_hour(p_city_id TEXT)
RETURNS TABLE (r_player_id UUID, r_pts_per_hour NUMERIC)
LANGUAGE plpgsql STABLE AS $$
BEGIN
  -- Team-member players: use team corridor multipliers
  RETURN QUERY
    SELECT
      bo.captured_by AS r_player_id,
      ROUND(SUM(
        m.multiplier * 2 + LEAST(bo.consecutive_days, 7)
      )::NUMERIC, 1) AS r_pts_per_hour
    FROM team_corridor_multipliers(p_city_id) m
    JOIN base_ownership bo ON bo.base_id = m.base_id
    WHERE bo.captured_by IS NOT NULL
    GROUP BY bo.captured_by;

  -- Solo players (no team): use solo corridor multipliers
  RETURN QUERY
    SELECT
      s.player_id AS r_player_id,
      ROUND(SUM(
        s.multiplier * 2 + LEAST(bo.consecutive_days, 7)
      )::NUMERIC, 1) AS r_pts_per_hour
    FROM solo_corridor_multipliers(p_city_id) s
    JOIN base_ownership bo ON bo.base_id = s.base_id
    GROUP BY s.player_id;
END;
$$;

CREATE OR REPLACE FUNCTION compute_team_pts_per_hour_global()
RETURNS TABLE (r_team_id UUID, r_pts_per_hour NUMERIC)
LANGUAGE plpgsql STABLE AS $$
DECLARE v_city TEXT;
BEGIN
  FOR v_city IN SELECT id FROM cities LOOP
    RETURN QUERY SELECT * FROM compute_team_pts_per_hour(v_city);
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION compute_player_pts_per_hour_global()
RETURNS TABLE (r_player_id UUID, r_pts_per_hour NUMERIC)
LANGUAGE plpgsql STABLE AS $$
DECLARE v_city TEXT;
BEGIN
  FOR v_city IN SELECT id FROM cities LOOP
    RETURN QUERY SELECT * FROM compute_player_pts_per_hour(v_city);
  END LOOP;
END;
$$;

-- ── check_and_award_stickers (from 063) ───────────────────────────────────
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
  IF v_capture_count >= 1   THEN v_new_stickers := v_new_stickers || 's01'; END IF;
  IF v_capture_count >= 5   THEN v_new_stickers := v_new_stickers || 's02'; END IF;
  IF v_capture_count >= 10  THEN v_new_stickers := v_new_stickers || 's03'; END IF;
  IF v_capture_count >= 25  THEN v_new_stickers := v_new_stickers || 's04'; END IF;
  IF v_capture_count >= 50  THEN v_new_stickers := v_new_stickers || 's05'; END IF;
  IF v_capture_count >= 100 THEN v_new_stickers := v_new_stickers || 's06'; END IF;
  IF v_capture_count >= 500 THEN v_new_stickers := v_new_stickers || 's07'; END IF;

  -- Walking milestones
  IF v_distance_km >= 1   THEN v_new_stickers := v_new_stickers || 's08'; END IF;
  IF v_distance_km >= 5   THEN v_new_stickers := v_new_stickers || 's09'; END IF;
  IF v_distance_km >= 10  THEN v_new_stickers := v_new_stickers || 's10'; END IF;
  IF v_distance_km >= 42  THEN v_new_stickers := v_new_stickers || 's11'; END IF;
  IF v_distance_km >= 100 THEN v_new_stickers := v_new_stickers || 's12'; END IF;

  -- Streak & defense
  IF v_fortify_count >= 1  THEN v_new_stickers := v_new_stickers || 's13'; END IF;
  IF v_fortify_count >= 10 THEN v_new_stickers := v_new_stickers || 's14'; END IF;
  IF v_max_streak >= 7     THEN v_new_stickers := v_new_stickers || 's15'; END IF;
  IF v_max_streak >= 30    THEN v_new_stickers := v_new_stickers || 's16'; END IF;

  -- Team & social
  IF v_player.team_id IS NOT NULL THEN v_new_stickers := v_new_stickers || 's17'; END IF;
  IF v_friend_count >= 5          THEN v_new_stickers := v_new_stickers || 's20'; END IF;
  IF v_team_size >= 5             THEN v_new_stickers := v_new_stickers || 's19'; END IF;

  -- Territory
  IF v_revenge_count >= 1  THEN v_new_stickers := v_new_stickers || 's24'; END IF;
  IF v_koth_captures >= 1  THEN v_new_stickers := v_new_stickers || 's27'; END IF;

  -- Season & competition
  IF v_trophy_count >= 1   THEN v_new_stickers := v_new_stickers || 's29'; END IF;
  IF v_battle_wins >= 1    THEN v_new_stickers := v_new_stickers || 's31'; END IF;
  IF v_battle_wins >= 10 AND v_battle_losses = 0
                           THEN v_new_stickers := v_new_stickers || 's32'; END IF;

  -- Visits (s33 AND s34)
  IF v_visit_count >= 1    THEN v_new_stickers := v_new_stickers || 's33'; END IF;
  IF v_visit_count >= 10   THEN v_new_stickers := v_new_stickers || 's34'; END IF;

  -- Premium
  IF v_player.is_premium   THEN v_new_stickers := v_new_stickers || 's37'; END IF;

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


COMMIT;
