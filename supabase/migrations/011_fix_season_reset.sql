-- Migration: 011
-- Description: Fix season reset — restore capture_bonus_pts to 50 so the midnight
-- tick doesn't keep incrementing from whatever inflated value was left over.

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

    -- Award Most Efficient trophy (player with highest season_points on winning team)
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

    -- Reset base ownership for new season (bases go neutral, bonus resets to 50)
    UPDATE base_ownership
    SET team_id           = NULL,
        captured_by       = NULL,
        captured_at       = NULL,
        lock_expires_at   = NULL,
        consecutive_days  = 0,
        is_stronghold     = FALSE,
        capture_bonus_pts = 50,
        bonus_claimed_date = NULL,
        fortified_until   = NULL,
        season_id = (
          SELECT id FROM seasons
          WHERE city_id = v_city.city_id AND ended_at IS NULL
          ORDER BY season_num DESC LIMIT 1
        )
    WHERE base_id IN (SELECT id FROM bases WHERE city_id = v_city.city_id);
  END LOOP;
END;
$$;
