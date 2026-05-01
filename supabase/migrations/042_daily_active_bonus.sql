-- Migration: 042
-- Daily active bonus: +25 pts for first action of the day (capture, fortify, or visit).
-- Per-player, resets daily. Separate from the per-base first-capture bonus.

ALTER TABLE players ADD COLUMN IF NOT EXISTS last_daily_bonus_date DATE;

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
