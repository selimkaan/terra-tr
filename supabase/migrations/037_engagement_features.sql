SET search_path TO public, extensions;

-- Migration: 037
-- Description: Engagement features batch — base history, ghost bases, lucky base,
--   king of the hill, bounties, notifications, player titles, base naming rights,
--   end-of-season awards.

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. BASE HISTORY LOG
--    Every ownership change is recorded. Replaces capture_events for the
--    player-facing timeline (capture_events is the audit log).
-- ─────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS base_history (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  base_id     TEXT NOT NULL REFERENCES bases(id),
  player_id   UUID REFERENCES players(id),
  team_id     UUID REFERENCES teams(id),
  action      TEXT NOT NULL CHECK (action IN ('captured', 'fortified', 'lost', 'neutralized')),
  points      INT DEFAULT 0,
  season_id   UUID REFERENCES seasons(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_base_history_base_id ON base_history(base_id, created_at DESC);
CREATE INDEX idx_base_history_player_id ON base_history(player_id, created_at DESC);

ALTER TABLE base_history ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Anyone can read base history"
  ON base_history FOR SELECT USING (true);


-- ─────────────────────────────────────────────────────────────────────────────
-- 2. GHOST BASES
--    Computed at query time: base is "ghost" if owner last_active_at < NOW() - 7 days.
--    No new table needed — add is_ghost to the bases_near_point RPC and view.
-- ─────────────────────────────────────────────────────────────────────────────

-- Add ghost flag to base_ownership for cache-friendly queries
ALTER TABLE base_ownership ADD COLUMN IF NOT EXISTS is_ghost BOOLEAN DEFAULT FALSE;

-- Cron job to mark ghost bases (runs daily at midnight)
CREATE OR REPLACE FUNCTION mark_ghost_bases() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  -- Mark bases as ghost when owner has been inactive 7+ days
  UPDATE base_ownership bo
  SET is_ghost = TRUE
  FROM players p
  WHERE bo.captured_by = p.id
    AND p.last_active_at < NOW() - INTERVAL '7 days'
    AND bo.captured_by IS NOT NULL
    AND bo.is_ghost = FALSE;

  -- Unmark if owner became active again
  UPDATE base_ownership bo
  SET is_ghost = FALSE
  FROM players p
  WHERE bo.captured_by = p.id
    AND p.last_active_at >= NOW() - INTERVAL '7 days'
    AND bo.is_ghost = TRUE;

  -- Neutral bases are never ghost
  UPDATE base_ownership
  SET is_ghost = FALSE
  WHERE captured_by IS NULL AND is_ghost = TRUE;
END;
$$;

SELECT cron.schedule('mark-ghost-bases', '0 8 * * *', 'SELECT mark_ghost_bases()');


-- ─────────────────────────────────────────────────────────────────────────────
-- 3. LUCKY BASE
--    One random uncaptured base per city per day. 3x point multiplier.
-- ─────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS lucky_bases (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  city_id     TEXT NOT NULL REFERENCES cities(id),
  base_id     TEXT NOT NULL REFERENCES bases(id),
  active_date DATE NOT NULL,
  multiplier  INT NOT NULL DEFAULT 3,
  claimed_by  UUID REFERENCES players(id),  -- NULL until someone captures it
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX idx_lucky_bases_city_date ON lucky_bases(city_id, active_date);
CREATE INDEX idx_lucky_bases_base_date ON lucky_bases(base_id, active_date);

ALTER TABLE lucky_bases ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Anyone can read lucky bases" ON lucky_bases FOR SELECT USING (true);

-- Pick a random uncaptured base per city each day
CREATE OR REPLACE FUNCTION pick_lucky_bases() RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  r RECORD;
  v_base_id TEXT;
BEGIN
  FOR r IN SELECT id FROM cities LOOP
    -- Pick a random neutral (uncaptured) base
    SELECT bo.base_id INTO v_base_id
    FROM base_ownership bo
    JOIN bases b ON b.id = bo.base_id
    WHERE b.city_id = r.id
      AND b.status = 'approved'
      AND bo.captured_by IS NULL
    ORDER BY RANDOM()
    LIMIT 1;

    -- If no neutral bases, pick any base
    IF v_base_id IS NULL THEN
      SELECT bo.base_id INTO v_base_id
      FROM base_ownership bo
      JOIN bases b ON b.id = bo.base_id
      WHERE b.city_id = r.id
        AND b.status = 'approved'
      ORDER BY RANDOM()
      LIMIT 1;
    END IF;

    IF v_base_id IS NOT NULL THEN
      INSERT INTO lucky_bases (city_id, base_id, active_date)
      VALUES (r.id, v_base_id, CURRENT_DATE)
      ON CONFLICT (city_id, active_date) DO NOTHING;
    END IF;
  END LOOP;
END;
$$;

SELECT cron.schedule('pick-lucky-bases', '0 16 * * *', 'SELECT pick_lucky_bases()');
-- 16:00 UTC = 08:00 PST when capture window opens


-- ─────────────────────────────────────────────────────────────────────────────
-- 4. KING OF THE HILL
--    2-3 bases per city per season. 5x points, can't be fortified.
-- ─────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS koth_bases (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  city_id     TEXT NOT NULL REFERENCES cities(id),
  base_id     TEXT NOT NULL REFERENCES bases(id),
  season_id   UUID NOT NULL REFERENCES seasons(id),
  multiplier  INT NOT NULL DEFAULT 5,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX idx_koth_bases_season_base ON koth_bases(season_id, base_id);
CREATE INDEX idx_koth_bases_city_season ON koth_bases(city_id, season_id);

ALTER TABLE koth_bases ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Anyone can read koth bases" ON koth_bases FOR SELECT USING (true);

-- Called during season reset to pick new KOTH bases
CREATE OR REPLACE FUNCTION pick_koth_bases(p_city_id TEXT, p_season_id UUID) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  v_base RECORD;
  v_count INT := 0;
BEGIN
  FOR v_base IN
    SELECT b.id
    FROM bases b
    WHERE b.city_id = p_city_id AND b.status = 'approved'
    ORDER BY RANDOM()
    LIMIT 3
  LOOP
    INSERT INTO koth_bases (city_id, base_id, season_id)
    VALUES (p_city_id, v_base.id, p_season_id);
    v_count := v_count + 1;
  END LOOP;
END;
$$;


-- ─────────────────────────────────────────────────────────────────────────────
-- 5. BOUNTIES
--    Player with 5+ bases gets a bounty. Computed dynamically via view.
-- ─────────────────────────────────────────────────────────────────────────────

-- View: players with 5+ bases and their bounty bonus
CREATE OR REPLACE VIEW player_bounties AS
SELECT
  bo.captured_by AS player_id,
  p.username,
  p.team_id,
  COUNT(*) AS bases_held,
  -- Bounty bonus: +25 per base above 4 (5 bases = +25, 6 = +50, etc.)
  (COUNT(*)::INT - 4) * 25 AS bounty_bonus
FROM base_ownership bo
JOIN players p ON p.id = bo.captured_by
WHERE bo.captured_by IS NOT NULL
GROUP BY bo.captured_by, p.username, p.team_id
HAVING COUNT(*) >= 5;


-- ─────────────────────────────────────────────────────────────────────────────
-- 6. NOTIFICATIONS
--    General in-app notification table.
-- ─────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS notifications (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  player_id     UUID NOT NULL REFERENCES players(id),
  type          TEXT NOT NULL CHECK (type IN (
    'base_captured', 'base_lost', 'revenge', 'bounty_claimed',
    'title_earned', 'lucky_base', 'koth_alert', 'season_award',
    'team_invite', 'friend_request', 'general'
  )),
  title         TEXT NOT NULL,
  body          TEXT NOT NULL,
  data          JSONB DEFAULT '{}',  -- arbitrary payload (base_id, attacker, etc.)
  read          BOOLEAN DEFAULT FALSE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_notifications_player ON notifications(player_id, created_at DESC);
CREATE INDEX idx_notifications_unread ON notifications(player_id, read) WHERE read = FALSE;

ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Players can read own notifications"
  ON notifications FOR SELECT USING (player_id = auth.uid());

-- Auto-trim: keep last 100 notifications per player
CREATE OR REPLACE FUNCTION trim_notifications() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM notifications
  WHERE id IN (
    SELECT id FROM notifications
    WHERE player_id = NEW.player_id
    ORDER BY created_at DESC
    OFFSET 100
  );
  RETURN NEW;
END;
$$;

CREATE TRIGGER after_notification_insert
  AFTER INSERT ON notifications
  FOR EACH ROW EXECUTE FUNCTION trim_notifications();


-- ─────────────────────────────────────────────────────────────────────────────
-- 7. PLAYER TITLES
--    Stored on player record. Computed periodically or on demand.
-- ─────────────────────────────────────────────────────────────────────────────

ALTER TABLE players ADD COLUMN IF NOT EXISTS title TEXT;
ALTER TABLE players ADD COLUMN IF NOT EXISTS title_earned_at TIMESTAMPTZ;


-- ─────────────────────────────────────────────────────────────────────────────
-- 8. BASE NAMING RIGHTS
--    14+ consecutive days → player can set a custom subtitle.
-- ─────────────────────────────────────────────────────────────────────────────

ALTER TABLE base_ownership ADD COLUMN IF NOT EXISTS custom_name TEXT;
ALTER TABLE base_ownership ADD COLUMN IF NOT EXISTS custom_name_by UUID REFERENCES players(id);


-- ─────────────────────────────────────────────────────────────────────────────
-- 9. END-OF-SEASON AWARDS
--    Extend trophies table with new award types.
-- ─────────────────────────────────────────────────────────────────────────────

-- Drop the existing CHECK constraint on trophies.type and add new types
ALTER TABLE trophies DROP CONSTRAINT IF EXISTS trophies_type_check;
ALTER TABLE trophies ADD CONSTRAINT trophies_type_check
  CHECK (type IN (
    'district_champions', 'global_champions', 'most_efficient',
    'most_captures', 'longest_hold', 'biggest_corridor',
    'most_distance', 'comeback_king', 'most_fortifications'
  ));

-- Season awards table for the ceremony data
CREATE TABLE IF NOT EXISTS season_awards (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  season_id   UUID NOT NULL REFERENCES seasons(id),
  city_id     TEXT NOT NULL REFERENCES cities(id),
  category    TEXT NOT NULL CHECK (category IN (
    'most_captures', 'longest_hold', 'biggest_corridor',
    'most_distance', 'comeback_king', 'most_fortifications'
  )),
  player_id   UUID REFERENCES players(id),
  team_id     UUID REFERENCES teams(id),
  value       BIGINT NOT NULL,  -- the stat value (captures count, days held, meters walked, etc.)
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX idx_season_awards_unique ON season_awards(season_id, city_id, category);

ALTER TABLE season_awards ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Anyone can read season awards" ON season_awards FOR SELECT USING (true);


-- ─────────────────────────────────────────────────────────────────────────────
-- UPDATE do_capture TO LOG HISTORY + APPLY LUCKY/KOTH/BOUNTY MULTIPLIERS
-- ─────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION do_capture(
  p_player_id        UUID,
  p_team_id          UUID,
  p_base_id          TEXT,
  p_lat              DOUBLE PRECISION,
  p_lon              DOUBLE PRECISION,
  p_today            TEXT,
  p_is_premium       BOOLEAN,
  p_capture_tokens   INT,
  p_capture_radius_m INT
)
RETURNS JSON LANGUAGE plpgsql AS $$
DECLARE
  v_base      RECORD;
  v_season_id UUID;
  v_bonus_pts INT;
  v_bonus_claimed BOOLEAN;
  v_dist_m    DOUBLE PRECISION;
  v_is_lucky  BOOLEAN := FALSE;
  v_is_koth   BOOLEAN := FALSE;
  v_bounty    INT := 0;
  v_is_ghost  BOOLEAN := FALSE;
  v_multiplier INT := 1;
BEGIN
  -- 1. Load and lock base row + compute distance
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

  -- 2. Proximity check
  IF v_base.dist_m > p_capture_radius_m THEN
    RETURN json_build_object(
      'error', format('Too far from base (%sm, max %sm)',
                      ROUND(v_base.dist_m::numeric), p_capture_radius_m),
      'code', 'too_far'
    );
  END IF;

  -- 3. Cannot capture own base
  IF v_base.captured_by = p_player_id THEN
    RETURN json_build_object('error', 'You already own this base', 'code', 'own_base');
  END IF;

  -- 4. Cannot capture teammate's base
  IF p_team_id IS NOT NULL AND v_base.team_id = p_team_id THEN
    RETURN json_build_object('error', 'Cannot capture your teammate''s base', 'code', 'teammate_base');
  END IF;

  -- 5. Same-day protection (captured today = protected until midnight)
  IF v_base.captured_at IS NOT NULL
     AND (v_base.captured_at AT TIME ZONE 'UTC')::DATE = p_today::DATE THEN
    RETURN json_build_object(
      'error', 'This base was captured today — it''s protected until midnight',
      'code', 'captured_today'
    );
  END IF;

  -- 6. Fortification check — KOTH bases can't be fortified, so skip if KOTH
  v_is_koth := EXISTS(
    SELECT 1 FROM koth_bases kb
    JOIN seasons s ON s.id = kb.season_id AND s.ended_at IS NULL
    WHERE kb.base_id = p_base_id
  );

  IF NOT v_is_koth AND v_base.fortified_until::DATE = p_today::DATE THEN
    RETURN json_build_object('error', 'This base is fortified — come back tomorrow', 'code', 'fortified');
  END IF;

  -- 7. Ghost base check — 0 tokens needed
  v_is_ghost := COALESCE(v_base.is_ghost, FALSE);

  -- 8. Token check (skip for premium and ghost bases)
  IF NOT p_is_premium AND NOT v_is_ghost AND p_capture_tokens <= 0 THEN
    RETURN json_build_object('error', 'No capture tokens remaining today', 'code', 'no_tokens');
  END IF;

  -- 9. Deduct token (non-premium, non-ghost only)
  IF NOT p_is_premium AND NOT v_is_ghost THEN
    UPDATE players SET capture_tokens = capture_tokens - 1 WHERE id = p_player_id;
  END IF;

  -- 10. Determine capture bonus
  v_bonus_claimed := (v_base.bonus_claimed_date::DATE = p_today::DATE);
  v_bonus_pts     := CASE WHEN v_bonus_claimed THEN 0 ELSE COALESCE(v_base.capture_bonus_pts, 50) END;

  -- Stronghold bonus
  IF COALESCE(v_base.is_stronghold, FALSE) THEN
    v_bonus_pts := v_bonus_pts + 20;
  END IF;

  -- Lucky base multiplier (3x)
  v_is_lucky := EXISTS(
    SELECT 1 FROM lucky_bases
    WHERE base_id = p_base_id AND active_date = p_today::DATE AND claimed_by IS NULL
  );
  IF v_is_lucky THEN
    v_multiplier := 3;
    UPDATE lucky_bases SET claimed_by = p_player_id
    WHERE base_id = p_base_id AND active_date = p_today::DATE AND claimed_by IS NULL;
  END IF;

  -- KOTH multiplier (5x) — overrides lucky if both
  IF v_is_koth THEN
    v_multiplier := 5;
  END IF;

  -- Bounty bonus — check if previous owner had 5+ bases
  IF v_base.captured_by IS NOT NULL THEN
    SELECT COALESCE((COUNT(*)::INT - 4) * 25, 0) INTO v_bounty
    FROM base_ownership
    WHERE captured_by = v_base.captured_by;
    IF v_bounty < 0 THEN v_bounty := 0; END IF;
  END IF;

  -- Apply multiplier and bounty
  v_bonus_pts := v_bonus_pts * v_multiplier + v_bounty;

  -- 11. Get current season
  SELECT id INTO v_season_id
  FROM seasons
  WHERE city_id = v_base.b_city_id AND ended_at IS NULL
  ORDER BY season_num DESC
  LIMIT 1;

  -- 12. Award pts to player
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

  -- 13. Award pts to team
  IF p_team_id IS NOT NULL AND v_bonus_pts > 0 THEN
    UPDATE teams
    SET total_points  = total_points  + v_bonus_pts,
        season_points = season_points + v_bonus_pts
    WHERE id = p_team_id;
  END IF;

  -- 14. Log "lost" history for previous owner
  IF v_base.captured_by IS NOT NULL THEN
    INSERT INTO base_history (base_id, player_id, team_id, action, points, season_id)
    VALUES (p_base_id, v_base.captured_by, v_base.team_id, 'lost', 0, v_season_id);
  END IF;

  -- 15. Transfer ownership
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

  -- 16. Log "captured" history for new owner
  INSERT INTO base_history (base_id, player_id, team_id, action, points, season_id)
  VALUES (p_base_id, p_player_id, p_team_id, 'captured', v_bonus_pts, v_season_id);

  -- 17. Log capture event (audit)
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
    'multiplier',            v_multiplier
  );
END;
$$;


-- ─────────────────────────────────────────────────────────────────────────────
-- UPDATE do_fortify TO BLOCK KOTH BASES + LOG HISTORY
-- ─────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION do_fortify(
  p_player_id            UUID,
  p_team_id              UUID,
  p_base_id              TEXT,
  p_lat                  DOUBLE PRECISION,
  p_lon                  DOUBLE PRECISION,
  p_today                TEXT,
  p_capture_radius_m     INT,
  p_fortify_own_pts      INT,
  p_fortify_teammate_pts INT
)
RETURNS JSON LANGUAGE plpgsql AS $$
DECLARE
  v_base              RECORD;
  v_is_owner          BOOLEAN;
  v_is_teammate_owner BOOLEAN;
  v_pts               INT;
  v_is_koth           BOOLEAN;
BEGIN
  -- Check if KOTH base (can't be fortified)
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

  -- 1. Load and lock base
  SELECT
    bo.*,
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

  -- 2. Ownership check
  v_is_owner          := (v_base.captured_by = p_player_id);
  v_is_teammate_owner := (p_team_id IS NOT NULL AND v_base.team_id = p_team_id);

  IF NOT v_is_owner AND NOT v_is_teammate_owner THEN
    RETURN json_build_object(
      'error', 'You can only fortify your own base or a teammate''s base',
      'code', 'forbidden'
    );
  END IF;

  -- 3. Neutral base check
  IF v_base.captured_by IS NULL AND v_base.team_id IS NULL THEN
    RETURN json_build_object('error', 'Neutral bases cannot be fortified', 'code', 'neutral');
  END IF;

  -- 4. Already fortified
  IF v_base.fortified_until::DATE = p_today::DATE THEN
    RETURN json_build_object('error', 'Base is already fortified today', 'code', 'already_fortified');
  END IF;

  -- 5. Proximity check
  IF v_base.dist_m > p_capture_radius_m THEN
    RETURN json_build_object(
      'error', format('Too far from base (%sm, max %sm)',
                      ROUND(v_base.dist_m::numeric), p_capture_radius_m),
      'code', 'too_far'
    );
  END IF;

  -- 6. Fortify the base
  UPDATE base_ownership SET fortified_until = p_today::DATE WHERE base_id = p_base_id;

  -- 7. Award points
  v_pts := CASE WHEN v_is_teammate_owner AND NOT v_is_owner
                THEN p_fortify_teammate_pts
                ELSE p_fortify_own_pts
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

  -- 8. Log fortify history
  INSERT INTO base_history (base_id, player_id, team_id, action, points)
  VALUES (p_base_id, p_player_id, p_team_id, 'fortified', v_pts);

  RETURN json_build_object(
    'outcome',        'fortified',
    'base_id',        p_base_id,
    'fortified_until', p_today,
    'points_awarded', v_pts
  );
END;
$$;


-- ─────────────────────────────────────────────────────────────────────────────
-- UPDATE bases_near_point TO INCLUDE NEW FLAGS
-- ─────────────────────────────────────────────────────────────────────────────

-- Must drop first — return type changed (added new columns)
DROP FUNCTION IF EXISTS bases_near_point(DOUBLE PRECISION, DOUBLE PRECISION, INT, TEXT);

CREATE OR REPLACE FUNCTION bases_near_point(
  p_lat       DOUBLE PRECISION,
  p_lon       DOUBLE PRECISION,
  p_radius_m  INT,
  p_city_id   TEXT
)
RETURNS TABLE (
  id                    TEXT,
  name                  TEXT,
  type                  TEXT,
  city_id               TEXT,
  lat                   DOUBLE PRECISION,
  lon                   DOUBLE PRECISION,
  team_id               UUID,
  team_name             TEXT,
  team_color            TEXT,
  is_stronghold         BOOLEAN,
  consecutive_days      INT,
  lock_expires_at       TIMESTAMPTZ,
  captured_by           UUID,
  captured_by_username  TEXT,
  captured_at           TIMESTAMPTZ,
  capture_bonus_pts     INT,
  bonus_claimed_date    DATE,
  fortified_until       DATE,
  is_ghost              BOOLEAN,
  is_lucky              BOOLEAN,
  is_koth               BOOLEAN,
  has_bounty            BOOLEAN,
  bounty_bonus          INT,
  custom_name           TEXT
)
LANGUAGE sql STABLE AS $$
  SELECT
    b.id,
    b.name,
    b.type,
    b.city_id,
    ST_Y(b.location::GEOMETRY)  AS lat,
    ST_X(b.location::GEOMETRY)  AS lon,
    bo.team_id,
    t.name                      AS team_name,
    COALESCE(t.color, p.color)  AS team_color,
    COALESCE(bo.is_stronghold, FALSE),
    COALESCE(bo.consecutive_days, 0),
    bo.lock_expires_at,
    bo.captured_by,
    p.username                  AS captured_by_username,
    bo.captured_at,
    COALESCE(bo.capture_bonus_pts, 50),
    bo.bonus_claimed_date,
    bo.fortified_until,
    COALESCE(bo.is_ghost, FALSE) AS is_ghost,
    EXISTS(
      SELECT 1 FROM lucky_bases lb
      WHERE lb.base_id = b.id AND lb.active_date = CURRENT_DATE AND lb.claimed_by IS NULL
    ) AS is_lucky,
    EXISTS(
      SELECT 1 FROM koth_bases kb
      JOIN seasons s ON s.id = kb.season_id AND s.ended_at IS NULL
      WHERE kb.base_id = b.id
    ) AS is_koth,
    EXISTS(
      SELECT 1 FROM base_ownership bo2
      WHERE bo2.captured_by = bo.captured_by
      GROUP BY bo2.captured_by
      HAVING COUNT(*) >= 5
    ) AS has_bounty,
    COALESCE(
      (SELECT (COUNT(*)::INT - 4) * 25
       FROM base_ownership bo3
       WHERE bo3.captured_by = bo.captured_by
       GROUP BY bo3.captured_by
       HAVING COUNT(*) >= 5),
      0
    ) AS bounty_bonus,
    bo.custom_name
  FROM bases b
  JOIN base_ownership bo ON bo.base_id = b.id
  LEFT JOIN teams t ON t.id = bo.team_id
  LEFT JOIN players p ON p.id = bo.captured_by
  WHERE b.city_id = p_city_id
    AND b.status = 'approved'
    AND ST_DWithin(
      b.location,
      ST_SetSRID(ST_MakePoint(p_lon, p_lat), 4326)::geography,
      p_radius_m
    )
  ORDER BY ST_Distance(
    b.location,
    ST_SetSRID(ST_MakePoint(p_lon, p_lat), 4326)::geography
  );
$$;


-- ─────────────────────────────────────────────────────────────────────────────
-- ADD koth_no_fortify TO capture router error map (handled in Python)
-- ─────────────────────────────────────────────────────────────────────────────
-- No SQL needed — Python-side change only.


-- ─────────────────────────────────────────────────────────────────────────────
-- SEASON RESET: pick KOTH + compute awards
-- Update the existing run_season_reset to include new features
-- ─────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION compute_season_awards(p_season_id UUID, p_city_id TEXT) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  v_rec RECORD;
BEGIN
  -- Most captures
  SELECT attacker_id AS pid, COUNT(*) AS val INTO v_rec
  FROM capture_events
  WHERE season_id = p_season_id AND outcome = 'success'
  GROUP BY attacker_id ORDER BY val DESC LIMIT 1;
  IF v_rec IS NOT NULL THEN
    INSERT INTO season_awards (season_id, city_id, category, player_id, value)
    VALUES (p_season_id, p_city_id, 'most_captures', v_rec.pid, v_rec.val)
    ON CONFLICT (season_id, city_id, category) DO NOTHING;
  END IF;

  -- Longest hold (max consecutive_days at season end)
  SELECT bo.captured_by AS pid, MAX(bo.consecutive_days) AS val INTO v_rec
  FROM base_ownership bo
  JOIN bases b ON b.id = bo.base_id
  WHERE b.city_id = p_city_id AND bo.captured_by IS NOT NULL
  GROUP BY bo.captured_by ORDER BY val DESC LIMIT 1;
  IF v_rec IS NOT NULL THEN
    INSERT INTO season_awards (season_id, city_id, category, player_id, value)
    VALUES (p_season_id, p_city_id, 'longest_hold', v_rec.pid, v_rec.val)
    ON CONFLICT (season_id, city_id, category) DO NOTHING;
  END IF;

  -- Most distance walked
  SELECT id AS pid, distance_walked_m AS val INTO v_rec
  FROM players
  WHERE city_id = p_city_id AND distance_walked_m > 0
  ORDER BY val DESC LIMIT 1;
  IF v_rec IS NOT NULL THEN
    INSERT INTO season_awards (season_id, city_id, category, player_id, value)
    VALUES (p_season_id, p_city_id, 'most_distance', v_rec.pid, v_rec.val)
    ON CONFLICT (season_id, city_id, category) DO NOTHING;
  END IF;

  -- Most fortifications (count from base_history)
  SELECT player_id AS pid, COUNT(*) AS val INTO v_rec
  FROM base_history
  WHERE season_id = p_season_id AND action = 'fortified'
  GROUP BY player_id ORDER BY val DESC LIMIT 1;
  IF v_rec IS NOT NULL THEN
    INSERT INTO season_awards (season_id, city_id, category, player_id, value)
    VALUES (p_season_id, p_city_id, 'most_fortifications', v_rec.pid, v_rec.val)
    ON CONFLICT (season_id, city_id, category) DO NOTHING;
  END IF;
END;
$$;
