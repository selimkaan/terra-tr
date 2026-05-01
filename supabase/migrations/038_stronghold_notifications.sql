-- Migration: 038
-- Description: Notify all team members when a base becomes a stronghold (7 consecutive days).
--
-- The update_strongholds() function already runs hourly and self-selects cities
-- where local hour = 0 (midnight). This migration replaces the bulk UPDATE with a
-- row-by-row loop so we can identify newly-promoted bases and fan-out notifications
-- to every player on the owning team before flipping is_stronghold = TRUE.
--
-- Ownership semantics:
--   bo.team_id      — the team that controls the base (may be NULL if neutral)
--   bo.captured_by  — the individual player who made the last capture
-- Notifications go to all players on the team (team_id), not just the capturer,
-- because the whole team earns the stronghold through collective defence.

CREATE OR REPLACE FUNCTION update_strongholds()
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
  v_city   RECORD;
  v_base   RECORD;
  v_member RECORD;
BEGIN
  FOR v_city IN
    SELECT id, timezone
    FROM cities
    WHERE EXTRACT(HOUR FROM (NOW() AT TIME ZONE timezone)) = 0
  LOOP
    -- Increment consecutive days for all team-held bases in this city.
    -- Neutral bases (team_id IS NULL) never count toward stronghold.
    UPDATE base_ownership bo
    SET consecutive_days = consecutive_days + 1
    FROM bases b
    WHERE bo.base_id = b.id
      AND b.city_id  = v_city.id
      AND bo.team_id IS NOT NULL;

    -- Find bases that just crossed the 7-day threshold (not yet promoted).
    -- We iterate so we can insert notifications before flipping the flag.
    FOR v_base IN
      SELECT
        bo.base_id,
        bo.team_id,
        bo.captured_by,
        b.name AS base_name
      FROM base_ownership bo
      JOIN bases b ON b.id = bo.base_id
      WHERE b.city_id        = v_city.id
        AND bo.team_id       IS NOT NULL
        AND bo.consecutive_days >= 7
        AND bo.is_stronghold  = FALSE
    LOOP
      -- Promote to stronghold
      UPDATE base_ownership
      SET is_stronghold = TRUE
      WHERE base_id = v_base.base_id;

      -- Notify every player currently on the owning team.
      -- Using a loop instead of a bulk INSERT so the trim_notifications trigger
      -- fires once per player row, which is correct behaviour.
      FOR v_member IN
        SELECT id AS player_id
        FROM players
        WHERE team_id = v_base.team_id
      LOOP
        INSERT INTO notifications (player_id, type, title, body, data)
        VALUES (
          v_member.player_id,
          'general',
          'Stronghold Achieved!',
          v_base.base_name
            || ' is now a Stronghold — enemies earn +20 bonus for capturing it. Fortify daily to keep it!',
          jsonb_build_object(
            'base_id',   v_base.base_id,
            'base_name', v_base.base_name,
            'team_id',   v_base.team_id
          )
        );
      END LOOP;
    END LOOP;
  END LOOP;
END;
$$;
