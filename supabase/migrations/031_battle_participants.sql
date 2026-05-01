-- Migration: 031
-- Multi-party battles: replace binary challenger/challenged with N-participant model.
--   • season_battle_participants holds one row per player or team in a battle (2–4).
--   • Team battles now require captain-only approval (no more all-member voting).
--   • winner_participant_id replaces winner_side for battle resolution.
--   • Existing battles are migrated automatically.
--   • run_season_reset updated to resolve multi-party battles at season close.

-- ── 1. Participants table ─────────────────────────────────────────────────────

CREATE TABLE season_battle_participants (
  id           UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  battle_id    UUID        NOT NULL REFERENCES season_battles(id) ON DELETE CASCADE,
  player_id    UUID        REFERENCES players(id),  -- set for personal battles
  team_id      UUID        REFERENCES teams(id),    -- set for team battles
  is_initiator BOOLEAN     NOT NULL DEFAULT FALSE,
  status       TEXT        NOT NULL DEFAULT 'pending'
                           CHECK (status IN ('pending', 'accepted', 'declined')),
  responded_at TIMESTAMPTZ,
  -- Exactly one of player_id / team_id must be set (XOR)
  CONSTRAINT chk_participant_subject
    CHECK ((player_id IS NOT NULL) <> (team_id IS NOT NULL))
);

-- Partial unique indexes so the same player/team can't appear twice in one battle
CREATE UNIQUE INDEX idx_battle_part_player
  ON season_battle_participants (battle_id, player_id) WHERE player_id IS NOT NULL;
CREATE UNIQUE INDEX idx_battle_part_team
  ON season_battle_participants (battle_id, team_id) WHERE team_id IS NOT NULL;

CREATE INDEX idx_battle_part_battle    ON season_battle_participants (battle_id);
CREATE INDEX idx_battle_part_player_id ON season_battle_participants (player_id) WHERE player_id IS NOT NULL;
CREATE INDEX idx_battle_part_team_id   ON season_battle_participants (team_id)   WHERE team_id   IS NOT NULL;

-- ── 2. winner_participant_id on season_battles ────────────────────────────────

ALTER TABLE season_battles ADD COLUMN IF NOT EXISTS winner_participant_id UUID;

-- ── 3. Migrate existing binary battles ───────────────────────────────────────

-- Challenger → is_initiator=true, always already accepted
INSERT INTO season_battle_participants
  (battle_id, player_id, team_id, is_initiator, status, responded_at)
SELECT
  id,
  challenger_id,
  challenger_team_id,
  TRUE,
  'accepted',
  created_at
FROM season_battles;

-- Challenged party → infer status from the battle's current status
INSERT INTO season_battle_participants
  (battle_id, player_id, team_id, is_initiator, status)
SELECT
  id,
  challenged_id,
  challenged_team_id,
  FALSE,
  CASE
    WHEN status IN ('active', 'completed') THEN 'accepted'
    WHEN status = 'declined'              THEN 'declined'
    ELSE                                       'pending'
  END
FROM season_battles;

-- Backfill winner_participant_id for already-completed battles
UPDATE season_battles sb
SET winner_participant_id = (
  SELECT sp.id
  FROM season_battle_participants sp
  WHERE sp.battle_id = sb.id
    AND CASE
          WHEN sb.winner_side = 'challenger' THEN sp.is_initiator = TRUE
          WHEN sb.winner_side = 'challenged' THEN sp.is_initiator = FALSE
          ELSE FALSE
        END
  LIMIT 1
)
WHERE sb.status = 'completed' AND sb.winner_side IS NOT NULL;

-- ── 4. Updated run_season_reset (multi-party aware) ──────────────────────────

CREATE OR REPLACE FUNCTION run_season_reset()
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
  v_city              RECORD;
  v_season            seasons;
  v_team_winner       teams;
  v_per_capita_winner RECORD;
  v_year              INT := EXTRACT(YEAR  FROM NOW())::INT;
  v_month             INT := EXTRACT(MONTH FROM NOW())::INT;
BEGIN

  -- ── Phase 0: Resolve all active battles (must run before season_points reset)

  DROP TABLE IF EXISTS _resolved_battles;
  CREATE TEMP TABLE _resolved_battles (
    battle_id             UUID,
    winner_participant_id UUID
  );

  -- Personal battles: winner = accepted participant with highest season_points.
  -- DISTINCT ON picks first row per battle_id; ORDER ensures highest pts is first.
  INSERT INTO _resolved_battles
  SELECT DISTINCT ON (b.id)
    b.id,
    sp.id AS winner_participant_id
  FROM season_battles b
  JOIN season_battle_participants sp
    ON  sp.battle_id = b.id
    AND sp.status    = 'accepted'
    AND sp.player_id IS NOT NULL
  JOIN players p ON p.id = sp.player_id
  WHERE b.type        = 'personal'
    AND b.status      = 'active'
    AND b.season_year  = v_year
    AND b.season_month = v_month
  ORDER BY b.id, p.season_points DESC, p.id ASC; -- ASC id for deterministic tiebreak

  -- Team battles: winner = accepted participant whose team has highest season_points.
  INSERT INTO _resolved_battles
  SELECT DISTINCT ON (b.id)
    b.id,
    sp.id AS winner_participant_id
  FROM season_battles b
  JOIN season_battle_participants sp
    ON  sp.battle_id = b.id
    AND sp.status    = 'accepted'
    AND sp.team_id   IS NOT NULL
  JOIN teams t ON t.id = sp.team_id
  WHERE b.type        = 'team'
    AND b.status      = 'active'
    AND b.season_year  = v_year
    AND b.season_month = v_month
  ORDER BY b.id, t.season_points DESC, t.id ASC;

  -- Mark battles completed + set winner_participant_id
  UPDATE season_battles sb
  SET
    status                = 'completed',
    winner_participant_id = rb.winner_participant_id,
    -- Keep winner_side for backward compat on 2-participant (binary) battles
    winner_side = CASE
      WHEN (SELECT is_initiator FROM season_battle_participants WHERE id = rb.winner_participant_id)
        THEN 'challenger'
      ELSE 'challenged'
    END
  FROM _resolved_battles rb
  WHERE sb.id = rb.battle_id;

  -- battle_wins: personal — winning player
  UPDATE players
  SET battle_wins = battle_wins + 1
  FROM _resolved_battles rb
  JOIN season_battle_participants sp
    ON  sp.id        = rb.winner_participant_id
    AND sp.player_id IS NOT NULL
  WHERE players.id = sp.player_id;

  -- battle_losses: personal — all other accepted participants
  UPDATE players
  SET battle_losses = battle_losses + 1
  FROM season_battles b
  JOIN season_battle_participants sp
    ON  sp.battle_id = b.id
    AND sp.status    = 'accepted'
    AND sp.player_id IS NOT NULL
  WHERE b.id IN (SELECT battle_id FROM _resolved_battles)
    AND sp.id NOT IN (
      SELECT winner_participant_id FROM _resolved_battles rb2 WHERE rb2.battle_id = b.id
    )
    AND players.id = sp.player_id;

  -- battle_wins: team — all current members of winning team
  UPDATE players
  SET battle_wins = battle_wins + 1
  FROM _resolved_battles rb
  JOIN season_battle_participants sp
    ON  sp.id      = rb.winner_participant_id
    AND sp.team_id IS NOT NULL
  WHERE players.team_id = sp.team_id;

  -- battle_losses: team — all members of every losing accepted team
  UPDATE players
  SET battle_losses = battle_losses + 1
  FROM season_battles b
  JOIN season_battle_participants sp
    ON  sp.battle_id = b.id
    AND sp.status    = 'accepted'
    AND sp.team_id   IS NOT NULL
  WHERE b.id IN (SELECT battle_id FROM _resolved_battles)
    AND sp.id NOT IN (
      SELECT winner_participant_id FROM _resolved_battles rb2 WHERE rb2.battle_id = b.id
    )
    AND players.team_id = sp.team_id;

  DROP TABLE IF EXISTS _resolved_battles;

  -- ── Phase 1: Per-city trophy awards + season rollover ────────────────────

  FOR v_city IN SELECT DISTINCT city_id FROM seasons WHERE ended_at IS NULL LOOP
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

    -- Award Most Efficient trophy (top scorer on winning team)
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
    UPDATE teams   SET season_points = 0 WHERE city_id = v_city.city_id;
    UPDATE players SET season_points = 0 WHERE city_id = v_city.city_id;

    -- Reset base ownership for new season (bases go neutral)
    UPDATE base_ownership
    SET team_id          = NULL,
        captured_by      = NULL,
        captured_at      = NULL,
        lock_expires_at  = NULL,
        consecutive_days = 0,
        is_stronghold    = FALSE,
        season_id        = (
          SELECT id FROM seasons
          WHERE city_id = v_city.city_id AND ended_at IS NULL
          ORDER BY season_num DESC LIMIT 1
        )
    WHERE base_id IN (SELECT id FROM bases WHERE city_id = v_city.city_id);

  END LOOP;
END;
$$;
