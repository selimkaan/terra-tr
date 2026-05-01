-- Migration: 030
-- Description: Bug fixes
--   1. run_season_reset: resolve active battles before resetting season_points,
--      set winner_side, increment battle_wins / battle_losses on players.
--   2. bases_with_owner view: expose captured_by so visit.py can check ownership.
--      (captured_by was already present — no change needed there.)

-- ─────────────────────────────────────────────────────────────────────────────
-- Rewrite run_season_reset to resolve battles first
-- ─────────────────────────────────────────────────────────────────────────────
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

  -- ── Phase 0: Resolve all active battles (must run BEFORE season_points reset) ──

  -- Temp table to hold just-resolved battle ids + outcome
  DROP TABLE IF EXISTS _resolved_battles;
  CREATE TEMP TABLE _resolved_battles (
    battle_id    UUID,
    winner_side  TEXT,
    challenger_id UUID,
    challenged_id UUID
  );

  -- Personal battles: compare each player's current season_points
  INSERT INTO _resolved_battles
  SELECT
    sb.id,
    CASE WHEN cp.season_points >= cd.season_points THEN 'challenger' ELSE 'challenged' END,
    sb.challenger_id,
    sb.challenged_id
  FROM season_battles sb
  JOIN players cp ON cp.id = sb.challenger_id
  JOIN players cd ON cd.id = sb.challenged_id
  WHERE sb.type        = 'personal'
    AND sb.status      = 'active'
    AND sb.season_year  = v_year
    AND sb.season_month = v_month;

  -- Team battles: compare each team's current season_points
  INSERT INTO _resolved_battles
  SELECT
    sb.id,
    CASE WHEN ct.season_points >= cdt.season_points THEN 'challenger' ELSE 'challenged' END,
    sb.challenger_id,
    sb.challenged_id
  FROM season_battles sb
  JOIN teams ct  ON ct.id  = sb.challenger_team_id
  JOIN teams cdt ON cdt.id = sb.challenged_team_id
  WHERE sb.type        = 'team'
    AND sb.status      = 'active'
    AND sb.season_year  = v_year
    AND sb.season_month = v_month;

  -- Mark battles completed with winner
  UPDATE season_battles sb
  SET status      = 'completed',
      winner_side = rb.winner_side
  FROM _resolved_battles rb
  WHERE sb.id = rb.battle_id;

  -- Increment battle_wins
  UPDATE players
  SET battle_wins = battle_wins + 1
  FROM _resolved_battles rb
  WHERE (rb.winner_side = 'challenger' AND players.id = rb.challenger_id)
     OR (rb.winner_side = 'challenged' AND players.id = rb.challenged_id);

  -- Increment battle_losses
  UPDATE players
  SET battle_losses = battle_losses + 1
  FROM _resolved_battles rb
  WHERE (rb.winner_side = 'challenger' AND players.id = rb.challenged_id)
     OR (rb.winner_side = 'challenged' AND players.id = rb.challenger_id);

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
