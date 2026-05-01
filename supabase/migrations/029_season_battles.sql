-- Migration: 029
-- Description: Season battles (rival system).
--   Players/teams can challenge each other to a battle for the current season.
--   Winner = whoever has more season_points when the season closes.
--   For team battles all challenged-team members must approve.

CREATE TABLE season_battles (
  id                   UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at           TIMESTAMPTZ NOT NULL    DEFAULT now(),
  challenger_id        UUID        NOT NULL    REFERENCES players(id),
  challenged_id        UUID        NOT NULL    REFERENCES players(id),
  challenger_team_id   UUID                    REFERENCES teams(id),
  challenged_team_id   UUID                    REFERENCES teams(id),
  type                 TEXT        NOT NULL    CHECK (type IN ('personal', 'team')),
  status               TEXT        NOT NULL    DEFAULT 'pending'
                                               CHECK (status IN ('pending', 'active', 'completed', 'declined')),
  winner_side          TEXT                    CHECK (winner_side IN ('challenger', 'challenged')),
  season_year          INT         NOT NULL,
  season_month         INT         NOT NULL
);

-- One approval row per required approver.
-- Personal battle: just the challenged player.
-- Team battle: every member of the challenged team at challenge time.
CREATE TABLE season_battle_approvals (
  id           UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  battle_id    UUID        NOT NULL    REFERENCES season_battles(id) ON DELETE CASCADE,
  player_id    UUID        NOT NULL    REFERENCES players(id),
  status       TEXT        NOT NULL    DEFAULT 'pending'
                                       CHECK (status IN ('pending', 'approved', 'declined')),
  responded_at TIMESTAMPTZ,
  UNIQUE (battle_id, player_id)
);

-- Win/loss counters on players (permanent, never reset)
ALTER TABLE players ADD COLUMN IF NOT EXISTS battle_wins   INT NOT NULL DEFAULT 0;
ALTER TABLE players ADD COLUMN IF NOT EXISTS battle_losses INT NOT NULL DEFAULT 0;

-- Indexes for common lookups
CREATE INDEX IF NOT EXISTS idx_season_battles_challenger  ON season_battles (challenger_id);
CREATE INDEX IF NOT EXISTS idx_season_battles_challenged  ON season_battles (challenged_id);
CREATE INDEX IF NOT EXISTS idx_battle_approvals_player    ON season_battle_approvals (player_id);
CREATE INDEX IF NOT EXISTS idx_battle_approvals_battle    ON season_battle_approvals (battle_id);
