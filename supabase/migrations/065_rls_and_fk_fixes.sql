-- 065: RLS SELECT policies for tables missing them + FK fix on team_chat_messages.
--
-- Several tables had RLS enabled (default deny) but no SELECT policy, meaning
-- clients using the anon/authenticated key could not read them at all.
-- This migration adds the missing policies and fixes the player_id FK on
-- team_chat_messages to cascade deletion correctly (ON DELETE SET NULL).

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. Missing SELECT policies
-- ─────────────────────────────────────────────────────────────────────────────

-- player_stickers: players can read their own stickers.
-- (Policy already exists from 048 — guard with DROP IF EXISTS for idempotency.)
DROP POLICY IF EXISTS player_stickers_self_read ON player_stickers;
CREATE POLICY player_stickers_self_read ON player_stickers FOR SELECT
  USING (player_id IN (SELECT id FROM players WHERE auth_id = auth.uid()));

-- base_history: public read (activity feed, base detail screens).
-- RLS was enabled in 037 but no SELECT policy was ever created.
CREATE POLICY base_history_select ON base_history FOR SELECT USING (true);

-- koth_bases: public read (map markers, capture screen).
-- (Policy already exists from 037 — guard for idempotency.)
DROP POLICY IF EXISTS "Anyone can read koth bases" ON koth_bases;
CREATE POLICY koth_bases_select ON koth_bases FOR SELECT USING (true);

-- lucky_bases: public read (map markers, capture screen).
-- (Policy already exists from 037 — guard for idempotency.)
DROP POLICY IF EXISTS "Anyone can read lucky bases" ON lucky_bases;
CREATE POLICY lucky_bases_select ON lucky_bases FOR SELECT USING (true);

-- regions: public read (base generation metadata).
-- (Policy already exists from 050 — guard for idempotency.)
DROP POLICY IF EXISTS regions_select ON regions;
CREATE POLICY regions_select ON regions FOR SELECT USING (true);


-- ─────────────────────────────────────────────────────────────────────────────
-- 2. Fix team_chat_messages.player_id FK — add ON DELETE SET NULL
--    player_id is already nullable (system messages have NULL player_id).
--    Without this, deleting a player row is blocked by the FK constraint.
-- ─────────────────────────────────────────────────────────────────────────────

ALTER TABLE team_chat_messages
  DROP CONSTRAINT IF EXISTS team_chat_messages_player_id_fkey,
  ADD CONSTRAINT team_chat_messages_player_id_fkey
    FOREIGN KEY (player_id) REFERENCES players(id) ON DELETE SET NULL;
