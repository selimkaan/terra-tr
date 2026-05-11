-- 060: Database health cleanup — indexes, purge jobs, RLS policies.
--
-- 1. Missing indexes on trophies(player_id, season_id) and friends(addressee_id)
-- 2. Purge jobs for capture_events and base_history (>12 months)
-- 3. visit_bonuses RLS policy (service_role + player self-read)
-- 4. base_flags INSERT policy for authenticated players
-- 5. Drop duplicate fortified_until index


-- ─────────────────────────────────────────────────────────────────────────────
-- 1. Missing indexes
-- ─────────────────────────────────────────────────────────────────────────────

CREATE INDEX IF NOT EXISTS idx_trophies_player_id ON trophies (player_id);
CREATE INDEX IF NOT EXISTS idx_trophies_season_id ON trophies (season_id);
CREATE INDEX IF NOT EXISTS idx_trophies_team_id ON trophies (team_id);
CREATE INDEX IF NOT EXISTS idx_friends_addressee_id ON friends (addressee_id);

-- Drop duplicate index (026 and 034 both created a fortified_until partial index)
DROP INDEX IF EXISTS base_ownership_fortified_until_idx;


-- ─────────────────────────────────────────────────────────────────────────────
-- 2. Purge jobs for unbounded audit tables
-- ─────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION purge_old_capture_events()
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM capture_events WHERE completed_at < NOW() - INTERVAL '12 months';
END;
$$;

CREATE OR REPLACE FUNCTION purge_old_base_history()
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM base_history WHERE created_at < NOW() - INTERVAL '12 months';
END;
$$;

-- Weekly purge at 05:00 UTC on Sundays
SELECT cron.schedule('purge-capture-events', '0 5 * * 0', 'SELECT purge_old_capture_events()');
SELECT cron.schedule('purge-base-history', '0 5 * * 0', 'SELECT purge_old_base_history()');


-- ─────────────────────────────────────────────────────────────────────────────
-- 3. visit_bonuses RLS — players can read their own, service_role has full access
-- ─────────────────────────────────────────────────────────────────────────────

CREATE POLICY visit_bonuses_self_read ON visit_bonuses FOR SELECT
  USING (
    player_id IN (SELECT id FROM players WHERE auth_id = auth.uid())
  );

CREATE POLICY visit_bonuses_service_all ON visit_bonuses FOR ALL
  USING (auth.role() = 'service_role');


-- ─────────────────────────────────────────────────────────────────────────────
-- 4. base_flags INSERT policy — authenticated players can submit flags
-- ─────────────────────────────────────────────────────────────────────────────

CREATE POLICY base_flags_insert ON base_flags FOR INSERT
  WITH CHECK (
    player_id IN (SELECT id FROM players WHERE auth_id = auth.uid())
  );
