-- Terra 072: security + economy fixes (deep-audit). Transactional, idempotent.
BEGIN;

-- 072: Security + economy fixes (from deep audit).
--
-- 1. CRITICAL — players_self_update RLS bypass. The policy from 001 allows any
--    authenticated player to UPDATE their own players row via the anon key with
--    NO column restriction and NO WITH CHECK — so a player can set their own
--    total_points/season_points/capture_tokens/is_premium/xp directly, bypassing
--    every backend rule (token spend, capture logic, premium gating). The mobile
--    app NEVER writes players directly (all mutations go through the backend
--    service key), so we simply drop the policy. players_service_all still lets
--    the backend write; players_self_read still lets a player read their own row.
--
-- 2. HIGH — daily active bonus (+25) could be granted twice per real day:
--    (a) non-atomic check-then-write (concurrent capture+visit both pass the
--        SELECT before either UPDATE), and
--    (b) do_capture passed the BASE city's date while visit/fortify passed the
--        PLAYER's home-city date, so a cross-timezone base defeated the dedupe.
--    Fix: compute the date from the PLAYER's city timezone inside the function
--    (consistent across all call paths) and claim it with a single guarded,
--    atomic UPDATE. Team credit now also respects team_scale_factor.

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. Drop the economy-bypass RLS policy
-- ─────────────────────────────────────────────────────────────────────────────

DROP POLICY IF EXISTS players_self_update ON players;

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. Atomic, timezone-consistent daily active bonus
-- ─────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION award_daily_active_bonus(
  p_player_id UUID,
  p_team_id UUID,
  p_today DATE  -- kept for signature compatibility; the function now derives
                -- the authoritative date itself from the player's city tz
) RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
  v_today   DATE;
  v_rows    INT;
  DAILY_BONUS CONSTANT INT := 25;
BEGIN
  -- Authoritative "today" = the player's home-city local date. Every call path
  -- (capture / fortify / visit) now agrees, so the bonus can't be claimed twice
  -- per real day via a timezone mismatch.
  SELECT (NOW() AT TIME ZONE COALESCE(
            (SELECT timezone FROM cities WHERE id = pl.city_id), 'UTC'
          ))::DATE
    INTO v_today
    FROM players pl WHERE pl.id = p_player_id;

  -- Atomic claim: the guarded UPDATE succeeds for exactly the first action of
  -- the day (row lock serializes concurrent calls; the WHERE prevents re-award).
  UPDATE players
  SET last_daily_bonus_date = v_today,
      daily_streak = CASE WHEN last_daily_bonus_date = v_today - 1
                          THEN daily_streak + 1 ELSE 1 END,
      total_points  = total_points  + DAILY_BONUS,
      season_points = season_points + DAILY_BONUS,
      xp            = xp            + DAILY_BONUS
  WHERE id = p_player_id
    AND (last_daily_bonus_date IS NULL OR last_daily_bonus_date <> v_today);

  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows = 0 THEN
    RETURN 0;  -- already claimed today
  END IF;

  IF p_team_id IS NOT NULL THEN
    UPDATE teams
    SET total_points  = total_points  + ROUND(DAILY_BONUS * team_scale_factor(member_count)),
        season_points = season_points + ROUND(DAILY_BONUS * team_scale_factor(member_count))
    WHERE id = p_team_id;
  END IF;

  RETURN DAILY_BONUS;
END;
$$;

COMMIT;
