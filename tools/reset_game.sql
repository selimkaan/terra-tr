-- Terra — Full game state reset.
--
-- Resets all bases to neutral, zeroes all player/team stats, clears history.
-- Keeps: player accounts, team membership, bases, friends, trophies, stickers, season.
--
-- Usage (via Supabase CLI):
--   cd supabase && npx supabase db query --linked -f ../tools/reset_game.sql
--
-- Or call the function directly:
--   SELECT reset_game_state();

CREATE OR REPLACE FUNCTION reset_game_state()
RETURNS TEXT LANGUAGE plpgsql AS $$
DECLARE
  v_players  INT;
  v_bases    INT;
  v_teams    INT;
BEGIN
  -- 1. Truncate all transient/history tables
  TRUNCATE TABLE
    season_battles,        -- cascades to approvals + participants
    capture_events,
    capture_sessions,
    passive_point_ticks,
    base_history,
    visit_bonuses,
    lucky_bases,
    koth_bases,
    notifications,
    team_chat_messages,
    team_join_requests,
    base_flags,
    season_awards,
    spoofing_flags
  CASCADE;

  -- 2. Reset all bases to neutral (keep the rows for do_capture to find)
  UPDATE base_ownership SET
    team_id            = NULL,
    captured_by        = NULL,
    captured_at        = NULL,
    lock_expires_at    = NULL,
    consecutive_days   = 0,
    is_stronghold      = FALSE,
    is_ghost           = FALSE,
    fortified_until    = NULL,
    bonus_claimed_date = NULL,
    capture_bonus_pts  = 50,
    custom_name        = NULL,
    custom_name_by     = NULL,
    flag_count         = 0;
  GET DIAGNOSTICS v_bases = ROW_COUNT;

  -- 3. Zero all player stats (keep identity, auth, team membership)
  UPDATE players SET
    xp                = 0,
    total_points      = 0,
    season_points     = 0,
    all_time_captures = 0,
    distance_walked_m = 0,
    capture_tokens    = CASE WHEN is_premium THEN 20 ELSE 5 END,
    tokens_reset_at   = CURRENT_DATE,
    last_active_at    = NOW(),
    battle_wins       = 0,
    battle_losses     = 0,
    title             = NULL;
  GET DIAGNOSTICS v_players = ROW_COUNT;

  -- 4. Zero team points
  UPDATE teams SET
    total_points  = 0,
    season_points = 0;
  GET DIAGNOSTICS v_teams = ROW_COUNT;

  RETURN format('Reset complete: %s players, %s bases, %s teams', v_players, v_bases, v_teams);
END;
$$;

-- Run the reset
SELECT reset_game_state();
