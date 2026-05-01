-- Migration 023: atomic team member_count increment
-- Returns the new member_count row if increment succeeded (i.e. was below cap),
-- or NULL if the team was already at/above the cap.
-- Used by approve_join to prevent race conditions exceeding team_max_members.

CREATE OR REPLACE FUNCTION increment_team_member_count(
  p_team_id   UUID,
  p_max_count INT
)
RETURNS SETOF teams LANGUAGE sql AS $$
  UPDATE teams
  SET member_count = member_count + 1
  WHERE id = p_team_id
    AND member_count < p_max_count
  RETURNING *;
$$;
