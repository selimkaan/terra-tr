-- Migration: 034
-- Add indexes on base_ownership columns that appear in hot query paths:
--   captured_by  — scanned by leaderboard pts_per_hour, do_capture RPC,
--                  and bases_with_owner view when counting player bases.
--   fortified_until — filtered in do_capture to check if a base is fortified.
--   team_id      — scanned by corridor BFS and leaderboard team base counts.

CREATE INDEX IF NOT EXISTS idx_base_ownership_captured_by
    ON base_ownership (captured_by)
    WHERE captured_by IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_base_ownership_fortified_until
    ON base_ownership (fortified_until)
    WHERE fortified_until IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_base_ownership_team_id
    ON base_ownership (team_id)
    WHERE team_id IS NOT NULL;
