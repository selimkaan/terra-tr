-- Terra — Initial Schema
-- Migration: 001
-- Description: Core tables for GPS territory war game

-- Extensions
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- ─────────────────────────────────────────────────────────────────────────────
-- CITIES
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE cities (
  id          TEXT PRIMARY KEY,          -- e.g. "palo-alto-ca"
  name        TEXT NOT NULL,
  country     TEXT NOT NULL DEFAULT 'US',
  timezone    TEXT NOT NULL,             -- e.g. "America/Los_Angeles"
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ─────────────────────────────────────────────────────────────────────────────
-- BASES
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE bases (
  id          TEXT PRIMARY KEY,          -- e.g. "pa-001"
  city_id     TEXT NOT NULL REFERENCES cities(id),
  name        TEXT NOT NULL,
  type        TEXT NOT NULL CHECK (type IN ('park', 'garden', 'pedestrian')),
  location    GEOGRAPHY(POINT, 4326) NOT NULL,
  status      TEXT NOT NULL DEFAULT 'approved' CHECK (status IN ('pending', 'approved', 'rejected')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX bases_location_idx ON bases USING GIST (location);
CREATE INDEX bases_city_idx ON bases (city_id);

-- ─────────────────────────────────────────────────────────────────────────────
-- SEASONS
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE seasons (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  city_id     TEXT NOT NULL REFERENCES cities(id),
  season_num  INT NOT NULL,             -- monotonically increasing per city
  started_at  TIMESTAMPTZ NOT NULL,
  ended_at    TIMESTAMPTZ,
  UNIQUE (city_id, season_num)
);

-- ─────────────────────────────────────────────────────────────────────────────
-- TEAMS
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE teams (
  id            UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  city_id       TEXT NOT NULL REFERENCES cities(id),
  name          TEXT NOT NULL,
  color         TEXT NOT NULL,          -- hex color e.g. "#FF5733"
  captain_id    UUID,                   -- FK to players; set after player creation
  total_points  BIGINT NOT NULL DEFAULT 0,
  season_points BIGINT NOT NULL DEFAULT 0,
  member_count  INT NOT NULL DEFAULT 0 CHECK (member_count BETWEEN 0 AND 5),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (city_id, name)
);

-- ─────────────────────────────────────────────────────────────────────────────
-- PLAYERS
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE players (
  id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  auth_id           UUID UNIQUE,        -- Supabase auth.users.id (null until account created)
  username          TEXT UNIQUE,
  city_id           TEXT REFERENCES cities(id),
  team_id           UUID REFERENCES teams(id),
  xp                BIGINT NOT NULL DEFAULT 0,
  total_points      BIGINT NOT NULL DEFAULT 0,
  season_points     BIGINT NOT NULL DEFAULT 0,
  all_time_captures INT NOT NULL DEFAULT 0,
  distance_walked_m BIGINT NOT NULL DEFAULT 0,
  capture_tokens    INT NOT NULL DEFAULT 5,
  tokens_reset_at   DATE NOT NULL DEFAULT CURRENT_DATE,
  last_active_at    TIMESTAMPTZ,
  ftue_completed    BOOLEAN NOT NULL DEFAULT FALSE,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE teams ADD CONSTRAINT fk_captain FOREIGN KEY (captain_id) REFERENCES players(id);

CREATE INDEX players_team_idx ON players (team_id);
CREATE INDEX players_auth_idx ON players (auth_id);

-- ─────────────────────────────────────────────────────────────────────────────
-- BASE OWNERSHIP
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE base_ownership (
  base_id           TEXT PRIMARY KEY REFERENCES bases(id),
  team_id           UUID REFERENCES teams(id),             -- NULL = neutral
  captured_by       UUID REFERENCES players(id),
  captured_at       TIMESTAMPTZ,
  lock_expires_at   TIMESTAMPTZ,                           -- 24hr after capture
  consecutive_days  INT NOT NULL DEFAULT 0,                -- for stronghold tracking
  is_stronghold     BOOLEAN NOT NULL DEFAULT FALSE,
  season_id         UUID REFERENCES seasons(id)
);

CREATE INDEX base_ownership_team_idx ON base_ownership (team_id);
CREATE INDEX base_ownership_season_idx ON base_ownership (season_id);

-- ─────────────────────────────────────────────────────────────────────────────
-- CAPTURE EVENTS  (permanent record)
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE capture_events (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  base_id         TEXT NOT NULL REFERENCES bases(id),
  attacker_id     UUID NOT NULL REFERENCES players(id),
  attacker_team   UUID REFERENCES teams(id),
  defender_team   UUID REFERENCES teams(id),            -- NULL if neutral
  outcome         TEXT NOT NULL CHECK (outcome IN ('success', 'abandoned', 'expired')),
  points_awarded  INT NOT NULL DEFAULT 0,
  was_stronghold  BOOLEAN NOT NULL DEFAULT FALSE,
  started_at      TIMESTAMPTZ NOT NULL,
  completed_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  season_id       UUID REFERENCES seasons(id)
);

CREATE INDEX capture_events_base_idx ON capture_events (base_id);
CREATE INDEX capture_events_player_idx ON capture_events (attacker_id);
CREATE INDEX capture_events_team_idx ON capture_events (attacker_team);

-- ─────────────────────────────────────────────────────────────────────────────
-- CAPTURE SESSIONS  (in-progress captures)
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE capture_sessions (
  id                    UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  base_id               TEXT NOT NULL REFERENCES bases(id),
  attacker_id           UUID NOT NULL REFERENCES players(id),
  attacker_team         UUID REFERENCES teams(id),
  status                TEXT NOT NULL DEFAULT 'active'
                          CHECK (status IN ('active', 'success', 'abandoned', 'expired')),
  cumulative_walk_secs  INT NOT NULL DEFAULT 0,          -- walking time accrued (target: 180)
  last_heartbeat_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_lat              DOUBLE PRECISION,
  last_lon              DOUBLE PRECISION,
  started_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (base_id, status) DEFERRABLE INITIALLY DEFERRED  -- only one active session per base
);

CREATE INDEX capture_sessions_player_idx ON capture_sessions (attacker_id);
CREATE INDEX capture_sessions_base_idx ON capture_sessions (base_id);

-- ─────────────────────────────────────────────────────────────────────────────
-- VISIT BONUSES
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE visit_bonuses (
  id            UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  player_id     UUID NOT NULL REFERENCES players(id),
  base_id       TEXT NOT NULL REFERENCES bases(id),
  awarded_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  visit_date    DATE NOT NULL DEFAULT CURRENT_DATE,
  points        INT NOT NULL DEFAULT 25,
  UNIQUE (player_id, base_id, visit_date)   -- one visit bonus per base per day
);

-- daily cap enforced at app level (3 bases per player per day)
CREATE INDEX visit_bonuses_player_date_idx ON visit_bonuses (player_id, visit_date);

-- ─────────────────────────────────────────────────────────────────────────────
-- PASSIVE POINT TICKS  (audit log from pg_cron job)
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE passive_point_ticks (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  team_id     UUID NOT NULL REFERENCES teams(id),
  base_id     TEXT NOT NULL REFERENCES bases(id),
  points      INT NOT NULL,
  corridor    BOOLEAN NOT NULL DEFAULT FALSE,
  tick_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  season_id   UUID REFERENCES seasons(id)
);

CREATE INDEX passive_ticks_team_idx ON passive_point_ticks (team_id);
CREATE INDEX passive_ticks_at_idx ON passive_point_ticks (tick_at);

-- ─────────────────────────────────────────────────────────────────────────────
-- TEAM CHAT
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE team_chat_messages (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  team_id     UUID NOT NULL REFERENCES teams(id),
  player_id   UUID REFERENCES players(id),         -- NULL for system messages
  type        TEXT NOT NULL DEFAULT 'text' CHECK (type IN ('text', 'system')),
  body        TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX chat_team_time_idx ON team_chat_messages (team_id, created_at DESC);

-- Enforce 50-message cap and 7-day TTL via a trigger
CREATE OR REPLACE FUNCTION trim_team_chat()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  -- Delete messages older than 7 days
  DELETE FROM team_chat_messages
  WHERE team_id = NEW.team_id
    AND created_at < NOW() - INTERVAL '7 days';

  -- Keep only the latest 50 messages
  DELETE FROM team_chat_messages
  WHERE team_id = NEW.team_id
    AND id NOT IN (
      SELECT id FROM team_chat_messages
      WHERE team_id = NEW.team_id
      ORDER BY created_at DESC
      LIMIT 50
    );
  RETURN NEW;
END;
$$;

CREATE TRIGGER after_chat_insert
AFTER INSERT ON team_chat_messages
FOR EACH ROW EXECUTE FUNCTION trim_team_chat();

-- ─────────────────────────────────────────────────────────────────────────────
-- TEAM JOIN REQUESTS
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE team_join_requests (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  team_id     UUID NOT NULL REFERENCES teams(id),
  player_id   UUID NOT NULL REFERENCES players(id),
  status      TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at TIMESTAMPTZ,
  UNIQUE (team_id, player_id, status)
);

-- ─────────────────────────────────────────────────────────────────────────────
-- FRIENDS
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE friends (
  id            UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  requester_id  UUID NOT NULL REFERENCES players(id),
  addressee_id  UUID NOT NULL REFERENCES players(id),
  status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'rejected')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at   TIMESTAMPTZ,
  UNIQUE (requester_id, addressee_id),
  CHECK (requester_id <> addressee_id)
);

-- ─────────────────────────────────────────────────────────────────────────────
-- TROPHIES
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE trophies (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  season_id   UUID NOT NULL REFERENCES seasons(id),
  team_id     UUID REFERENCES teams(id),
  player_id   UUID REFERENCES players(id),
  type        TEXT NOT NULL CHECK (type IN ('district_champions', 'most_efficient')),
  awarded_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (
    (team_id IS NOT NULL AND type = 'district_champions') OR
    (player_id IS NOT NULL AND type = 'most_efficient')
  )
);

-- ─────────────────────────────────────────────────────────────────────────────
-- SPOOFING FLAGS
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE spoofing_flags (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  player_id   UUID NOT NULL REFERENCES players(id),
  reason      TEXT NOT NULL,
  severity    TEXT NOT NULL DEFAULT 'low' CHECK (severity IN ('low', 'medium', 'high')),
  flagged_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reviewed    BOOLEAN NOT NULL DEFAULT FALSE
);

-- ─────────────────────────────────────────────────────────────────────────────
-- ROW-LEVEL SECURITY
-- ─────────────────────────────────────────────────────────────────────────────

ALTER TABLE players ENABLE ROW LEVEL SECURITY;
ALTER TABLE teams ENABLE ROW LEVEL SECURITY;
ALTER TABLE team_chat_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE team_join_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE friends ENABLE ROW LEVEL SECURITY;
ALTER TABLE base_ownership ENABLE ROW LEVEL SECURITY;
ALTER TABLE capture_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE visit_bonuses ENABLE ROW LEVEL SECURITY;

-- Players: read own record, update own record
CREATE POLICY players_self_read ON players FOR SELECT USING (auth.uid() = auth_id);
CREATE POLICY players_self_update ON players FOR UPDATE USING (auth.uid() = auth_id);
-- Allow service role (backend) full access
CREATE POLICY players_service_all ON players FOR ALL USING (auth.role() = 'service_role');

-- Teams: anyone can read, only team members can update
CREATE POLICY teams_public_read ON teams FOR SELECT USING (TRUE);
CREATE POLICY teams_service_all ON teams FOR ALL USING (auth.role() = 'service_role');

-- Chat: team members only
CREATE POLICY chat_team_read ON team_chat_messages FOR SELECT
  USING (
    team_id IN (
      SELECT team_id FROM players WHERE auth_id = auth.uid()
    )
  );
CREATE POLICY chat_team_insert ON team_chat_messages FOR INSERT
  WITH CHECK (
    team_id IN (
      SELECT team_id FROM players WHERE auth_id = auth.uid()
    )
  );
CREATE POLICY chat_service_all ON team_chat_messages FOR ALL USING (auth.role() = 'service_role');

-- Base ownership: public read
CREATE POLICY base_ownership_public_read ON base_ownership FOR SELECT USING (TRUE);
CREATE POLICY base_ownership_service_all ON base_ownership FOR ALL USING (auth.role() = 'service_role');

-- Friends: read own requests
CREATE POLICY friends_own_read ON friends FOR SELECT
  USING (requester_id IN (SELECT id FROM players WHERE auth_id = auth.uid())
      OR addressee_id IN (SELECT id FROM players WHERE auth_id = auth.uid()));
CREATE POLICY friends_service_all ON friends FOR ALL USING (auth.role() = 'service_role');

-- ─────────────────────────────────────────────────────────────────────────────
-- HELPER VIEWS
-- ─────────────────────────────────────────────────────────────────────────────

-- District leaderboard: team standings within 5km of a point (computed at query time)
CREATE OR REPLACE VIEW team_leaderboard AS
SELECT
  t.id,
  t.name,
  t.color,
  t.city_id,
  t.member_count,
  t.season_points,
  t.total_points,
  ROUND(t.season_points::NUMERIC / GREATEST(t.member_count, 1), 2) AS per_capita_points
FROM teams t
WHERE t.member_count > 0
ORDER BY t.season_points DESC;

-- Active bases with owner info
CREATE OR REPLACE VIEW bases_with_owner AS
SELECT
  b.id,
  b.name,
  b.type,
  b.city_id,
  ST_Y(b.location::GEOMETRY) AS lat,
  ST_X(b.location::GEOMETRY) AS lon,
  bo.team_id,
  t.name AS team_name,
  t.color AS team_color,
  bo.is_stronghold,
  bo.consecutive_days,
  bo.lock_expires_at
FROM bases b
LEFT JOIN base_ownership bo ON bo.base_id = b.id
LEFT JOIN teams t ON t.id = bo.team_id
WHERE b.status = 'approved';
