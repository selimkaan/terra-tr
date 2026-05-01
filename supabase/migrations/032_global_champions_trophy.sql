-- Migration: 032
-- Global Champions trophy.
--   Each season close now awards TWO team trophies:
--     district_champions — top team in each city (existing, unchanged)
--     global_champions   — top team across ALL cities (new)
--   Legacy "global" scope ranks teams by global_champions count.
--   Legacy "city"   scope continues to rank by district_champions count.

-- ── 1. Extend the trophy type constraint ─────────────────────────────────────

-- Drop the two auto-named CHECK constraints on trophies and recreate them.
-- Postgres names them <table>_type_check and <table>_check by convention.
ALTER TABLE trophies DROP CONSTRAINT IF EXISTS trophies_type_check;
ALTER TABLE trophies DROP CONSTRAINT IF EXISTS trophies_check;

ALTER TABLE trophies
  ADD CONSTRAINT trophies_type_check
    CHECK (type IN ('district_champions', 'global_champions', 'most_efficient'));

ALTER TABLE trophies
  ADD CONSTRAINT trophies_check
    CHECK (
      (team_id   IS NOT NULL AND type IN ('district_champions', 'global_champions')) OR
      (player_id IS NOT NULL AND type = 'most_efficient')
    );

-- ── 2. Update legacy_team_standings view to expose both counts ────────────────
-- Must drop first because column names changed (trophy_count → district/global)
DROP VIEW IF EXISTS legacy_team_standings;

CREATE OR REPLACE VIEW legacy_team_standings AS
SELECT
  t.id,
  t.name,
  t.color,
  t.city_id,
  t.member_count,
  COUNT(CASE WHEN tr.type = 'district_champions' THEN 1 END)::INT AS district_trophy_count,
  COUNT(CASE WHEN tr.type = 'global_champions'   THEN 1 END)::INT AS global_trophy_count
FROM teams t
LEFT JOIN trophies tr
  ON tr.team_id = t.id
  AND tr.type IN ('district_champions', 'global_champions')
GROUP BY t.id, t.name, t.color, t.city_id, t.member_count;

-- ── 3. Updated run_season_reset — global champion awarded before city resets ──

CREATE OR REPLACE FUNCTION run_season_reset()
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
  v_city               RECORD;
  v_season             seasons;
  v_team_winner        teams;
  v_per_capita_winner  RECORD;
  v_global_team_id     UUID;
  v_global_city_id     TEXT;
  v_global_season_id   UUID;
  v_year               INT := EXTRACT(YEAR  FROM NOW())::INT;
  v_month              INT := EXTRACT(MONTH FROM NOW())::INT;
BEGIN

  -- ── Phase 0: Resolve all active battles (before season_points reset) ─────

  DROP TABLE IF EXISTS _resolved_battles;
  CREATE TEMP TABLE _resolved_battles (
    battle_id             UUID,
    winner_participant_id UUID
  );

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
  WHERE b.type = 'personal' AND b.status = 'active'
    AND b.season_year = v_year AND b.season_month = v_month
  ORDER BY b.id, p.season_points DESC, p.id ASC;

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
  WHERE b.type = 'team' AND b.status = 'active'
    AND b.season_year = v_year AND b.season_month = v_month
  ORDER BY b.id, t.season_points DESC, t.id ASC;

  UPDATE season_battles sb
  SET status                = 'completed',
      winner_participant_id = rb.winner_participant_id,
      winner_side = CASE
        WHEN (SELECT is_initiator FROM season_battle_participants WHERE id = rb.winner_participant_id)
          THEN 'challenger' ELSE 'challenged'
      END
  FROM _resolved_battles rb WHERE sb.id = rb.battle_id;

  UPDATE players SET battle_wins = battle_wins + 1
  FROM _resolved_battles rb
  JOIN season_battle_participants sp ON sp.id = rb.winner_participant_id AND sp.player_id IS NOT NULL
  WHERE players.id = sp.player_id;

  UPDATE players SET battle_losses = battle_losses + 1
  FROM season_battles b
  JOIN season_battle_participants sp ON sp.battle_id = b.id AND sp.status = 'accepted' AND sp.player_id IS NOT NULL
  WHERE b.id IN (SELECT battle_id FROM _resolved_battles)
    AND sp.id NOT IN (SELECT winner_participant_id FROM _resolved_battles rb2 WHERE rb2.battle_id = b.id)
    AND players.id = sp.player_id;

  UPDATE players SET battle_wins = battle_wins + 1
  FROM _resolved_battles rb
  JOIN season_battle_participants sp ON sp.id = rb.winner_participant_id AND sp.team_id IS NOT NULL
  WHERE players.team_id = sp.team_id;

  UPDATE players SET battle_losses = battle_losses + 1
  FROM season_battles b
  JOIN season_battle_participants sp ON sp.battle_id = b.id AND sp.status = 'accepted' AND sp.team_id IS NOT NULL
  WHERE b.id IN (SELECT battle_id FROM _resolved_battles)
    AND sp.id NOT IN (SELECT winner_participant_id FROM _resolved_battles rb2 WHERE rb2.battle_id = b.id)
    AND players.team_id = sp.team_id;

  DROP TABLE IF EXISTS _resolved_battles;

  -- ── Phase 0b: Global Champions trophy (before any season_points reset) ───
  -- Find the single team with the most season_points across ALL cities.
  -- Awarded to the STILL-OPEN season for that team's city (before we close it).

  SELECT t.id, t.city_id
  INTO   v_global_team_id, v_global_city_id
  FROM   teams t
  ORDER  BY t.season_points DESC, t.id ASC
  LIMIT  1;

  IF v_global_team_id IS NOT NULL THEN
    SELECT id INTO v_global_season_id
    FROM   seasons
    WHERE  city_id = v_global_city_id AND ended_at IS NULL
    ORDER  BY season_num DESC LIMIT 1;

    IF v_global_season_id IS NOT NULL THEN
      INSERT INTO trophies (season_id, team_id, type)
      VALUES (v_global_season_id, v_global_team_id, 'global_champions');
    END IF;
  END IF;

  -- ── Phase 1: Per-city trophy awards + season rollover ────────────────────

  FOR v_city IN SELECT DISTINCT city_id FROM seasons WHERE ended_at IS NULL LOOP
    SELECT * INTO v_season
    FROM seasons
    WHERE city_id = v_city.city_id AND ended_at IS NULL
    ORDER BY season_num DESC LIMIT 1;

    -- Award District Champions trophy (top team in this city)
    SELECT * INTO v_team_winner
    FROM teams
    WHERE city_id = v_city.city_id
    ORDER BY season_points DESC LIMIT 1;

    IF v_team_winner.id IS NOT NULL THEN
      INSERT INTO trophies (season_id, team_id, type)
      VALUES (v_season.id, v_team_winner.id, 'district_champions');
    END IF;

    -- Award Most Efficient trophy (top scorer on the district-winning team)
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

    -- Reset base ownership for new season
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
