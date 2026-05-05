-- 048: Sticker achievement system
-- Tracks which stickers each player has earned and when.

CREATE TABLE IF NOT EXISTS player_stickers (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  player_id  UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  sticker_id TEXT NOT NULL,          -- e.g. "s01", "s11", "s32"
  earned_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (player_id, sticker_id)
);

CREATE INDEX idx_player_stickers_player ON player_stickers(player_id);

ALTER TABLE player_stickers ENABLE ROW LEVEL SECURITY;

-- Players can read their own stickers
CREATE POLICY player_stickers_self_read ON player_stickers FOR SELECT
  USING (player_id IN (SELECT id FROM players WHERE auth_id = auth.uid()));


-- ─────────────────────────────────────────────────────────────────────────────
-- RPC: check_and_award_stickers
-- Evaluates all sticker conditions for a player and inserts any newly earned.
-- Returns the list of sticker_ids awarded in this call (empty = nothing new).
-- Called after captures, visits, team joins, etc.
-- ─────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION check_and_award_stickers(p_player_id UUID)
RETURNS JSON LANGUAGE plpgsql AS $$
DECLARE
  v_player       RECORD;
  v_new_stickers TEXT[] := '{}';
  v_capture_count INT;
  v_distance_km   FLOAT;
  v_fortify_count  INT;
  v_max_streak     INT;
  v_friend_count   INT;
  v_team_size      INT;
  v_corridor_max   INT;
  v_battle_wins    INT;
  v_battle_losses  INT;
  v_trophy_count   INT;
  v_visit_count    INT;
BEGIN
  -- Load player stats
  SELECT * INTO v_player FROM players WHERE id = p_player_id;
  IF NOT FOUND THEN RETURN '[]'::JSON; END IF;

  v_capture_count := COALESCE(v_player.all_time_captures, 0);
  v_distance_km   := COALESCE(v_player.distance_walked_m, 0) / 1000.0;

  -- Fortify count
  SELECT COUNT(*) INTO v_fortify_count
  FROM base_history WHERE player_id = p_player_id AND action = 'fortified';

  -- Max consecutive days streak
  SELECT COALESCE(MAX(consecutive_days), 0) INTO v_max_streak
  FROM base_ownership
  WHERE captured_by = p_player_id OR (
    v_player.team_id IS NOT NULL AND team_id = v_player.team_id
  );

  -- Friend count
  SELECT COUNT(*) INTO v_friend_count
  FROM friends
  WHERE status = 'accepted'
    AND (requester_id = p_player_id OR addressee_id = p_player_id);

  -- Team size
  IF v_player.team_id IS NOT NULL THEN
    SELECT COUNT(*) INTO v_team_size FROM players WHERE team_id = v_player.team_id;
  ELSE
    v_team_size := 0;
  END IF;

  -- Max corridor size (from corridor multiplier view or base_ownership BFS)
  -- Simplified: count max connected bases owned by player's team
  v_corridor_max := 1; -- default, will be overridden below
  IF v_player.team_id IS NOT NULL THEN
    SELECT COALESCE(MAX(component_size), 1) INTO v_corridor_max
    FROM (
      SELECT COUNT(*) AS component_size
      FROM base_ownership
      WHERE team_id = v_player.team_id
      GROUP BY team_id
    ) sub;
    -- This is a rough count; real corridor BFS is in the tick function.
    -- For sticker purposes, approximate: if they hold 4+ bases, assume corridor.
  END IF;

  -- Battle stats
  v_battle_wins := COALESCE(v_player.battle_wins, 0);
  v_battle_losses := COALESCE(v_player.battle_losses, 0);

  -- Trophy count
  SELECT COUNT(*) INTO v_trophy_count FROM trophies WHERE player_id = p_player_id;

  -- Visit count (unique bases visited)
  SELECT COUNT(DISTINCT base_id) INTO v_visit_count
  FROM visit_bonuses WHERE player_id = p_player_id;

  -- ── Evaluate each sticker ─────────────────────────────────────────────────

  -- Capture milestones
  IF v_capture_count >= 1   THEN v_new_stickers := v_new_stickers || 's01'; END IF;
  IF v_capture_count >= 5   THEN v_new_stickers := v_new_stickers || 's02'; END IF;
  IF v_capture_count >= 10  THEN v_new_stickers := v_new_stickers || 's03'; END IF;
  IF v_capture_count >= 25  THEN v_new_stickers := v_new_stickers || 's04'; END IF;
  IF v_capture_count >= 50  THEN v_new_stickers := v_new_stickers || 's05'; END IF;
  IF v_capture_count >= 100 THEN v_new_stickers := v_new_stickers || 's06'; END IF;
  IF v_capture_count >= 500 THEN v_new_stickers := v_new_stickers || 's07'; END IF;

  -- Walking milestones
  IF v_distance_km >= 1   THEN v_new_stickers := v_new_stickers || 's08'; END IF;
  IF v_distance_km >= 5   THEN v_new_stickers := v_new_stickers || 's09'; END IF;
  IF v_distance_km >= 10  THEN v_new_stickers := v_new_stickers || 's10'; END IF;
  IF v_distance_km >= 42  THEN v_new_stickers := v_new_stickers || 's11'; END IF;
  IF v_distance_km >= 100 THEN v_new_stickers := v_new_stickers || 's12'; END IF;

  -- Streak & defense
  IF v_fortify_count >= 1  THEN v_new_stickers := v_new_stickers || 's13'; END IF;
  IF v_fortify_count >= 10 THEN v_new_stickers := v_new_stickers || 's14'; END IF;
  IF v_max_streak >= 7     THEN v_new_stickers := v_new_stickers || 's15'; END IF;
  IF v_max_streak >= 30    THEN v_new_stickers := v_new_stickers || 's16'; END IF;

  -- Team & social
  IF v_player.team_id IS NOT NULL THEN v_new_stickers := v_new_stickers || 's17'; END IF;
  IF v_friend_count >= 5          THEN v_new_stickers := v_new_stickers || 's20'; END IF;
  IF v_team_size >= 5             THEN v_new_stickers := v_new_stickers || 's19'; END IF;

  -- Season & competition
  IF v_trophy_count >= 1   THEN v_new_stickers := v_new_stickers || 's29'; END IF;
  IF v_battle_wins >= 1    THEN v_new_stickers := v_new_stickers || 's31'; END IF;
  IF v_battle_wins >= 10 AND v_battle_losses = 0
                           THEN v_new_stickers := v_new_stickers || 's32'; END IF;

  -- Visits
  IF v_visit_count >= 1    THEN v_new_stickers := v_new_stickers || 's33'; END IF;

  -- Premium
  IF v_player.is_premium   THEN v_new_stickers := v_new_stickers || 's37'; END IF;

  -- ── Insert newly earned (skip duplicates via ON CONFLICT) ─────────────────
  DECLARE
    v_actually_new TEXT[] := '{}';
    v_sid TEXT;
  BEGIN
    FOREACH v_sid IN ARRAY v_new_stickers LOOP
      INSERT INTO player_stickers (player_id, sticker_id)
      VALUES (p_player_id, v_sid)
      ON CONFLICT (player_id, sticker_id) DO NOTHING;

      IF FOUND THEN
        v_actually_new := v_actually_new || v_sid;
      END IF;
    END LOOP;

    RETURN to_json(v_actually_new);
  END;
END;
$$;
