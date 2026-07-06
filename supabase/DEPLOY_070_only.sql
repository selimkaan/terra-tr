-- ============================================================================
-- Terra — Reconciliation ONLY (migration 070)
-- ============================================================================
-- Run this if you already ran the earlier deploy (056-069 landed) but not 070.
-- Creates the RPCs/table prod was missing: visit points, team join/leave,
-- leaderboard pts/hr, titles, stickers. Purely additive, idempotent,
-- transactional. Expect "Success. No rows returned."
-- ============================================================================
BEGIN;

-- Defensive: drop RETURNS TABLE functions first in case an old-shape version lurks
DROP FUNCTION IF EXISTS compute_team_pts_per_hour(TEXT);
DROP FUNCTION IF EXISTS compute_player_pts_per_hour(TEXT);
DROP FUNCTION IF EXISTS compute_team_pts_per_hour_global();
DROP FUNCTION IF EXISTS compute_player_pts_per_hour_global();

-- 070: Production RPC reconciliation.
--
-- Prod (kjdjwesbvtzennbqwhwo) was missing these functions/table that the
-- backend calls — so visit points, team join/leave, leaderboard pts/hr, title
-- eligibility, and stickers were all broken in production. Every object below
-- was verified compatible with prod's actual schema (columns/tables all exist).
-- Purely additive; no backend change needed (the backend already calls these).

-- ── player_stickers: earned stickers per player (definitions are in-app) ─────
CREATE TABLE IF NOT EXISTS player_stickers (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  player_id  UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  sticker_id TEXT NOT NULL,
  earned_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (player_id, sticker_id)
);
CREATE INDEX IF NOT EXISTS idx_player_stickers_player ON player_stickers(player_id);
ALTER TABLE player_stickers ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS player_stickers_self_read ON player_stickers;
CREATE POLICY player_stickers_self_read ON player_stickers FOR SELECT
  USING (player_id IN (SELECT id FROM players WHERE auth_id = auth.uid()));
DROP POLICY IF EXISTS player_stickers_service_all ON player_stickers;
CREATE POLICY player_stickers_service_all ON player_stickers FOR ALL
  USING (auth.role() = 'service_role');

-- ── get_player_longest_hold: undefined in repo; titles.py expects scalar int ─
CREATE OR REPLACE FUNCTION get_player_longest_hold(p_player_id UUID)
RETURNS INT LANGUAGE sql STABLE AS $$
  SELECT COALESCE(MAX(consecutive_days), 0)::INT
  FROM base_ownership WHERE captured_by = p_player_id;
$$;

-- ── increment_player_pts + decrement_team_member_count (from 044) ──────────
CREATE OR REPLACE FUNCTION increment_player_pts(p_player_id UUID, p_pts INT)
RETURNS VOID LANGUAGE sql AS $$
  UPDATE players
  SET total_points  = total_points  + p_pts,
      season_points = season_points + p_pts,
      xp            = xp            + p_pts,
      last_active_at = NOW()
  WHERE id = p_player_id;
$$;

CREATE OR REPLACE FUNCTION decrement_team_member_count(p_team_id UUID)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
  v_new_count INT;
BEGIN
  UPDATE teams
  SET member_count = GREATEST(member_count - 1, 0)
  WHERE id = p_team_id
  RETURNING member_count INTO v_new_count;
  RETURN v_new_count;
END;
$$;

-- ── increment_team_member_count (from 023) ────────────────────────────────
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

-- ── compute_*_pts_per_hour (from 062) ─────────────────────────────────────
CREATE OR REPLACE FUNCTION compute_team_pts_per_hour(p_city_id TEXT)
RETURNS TABLE (r_team_id UUID, r_pts_per_hour NUMERIC)
LANGUAGE plpgsql STABLE AS $$
BEGIN
  RETURN QUERY
    SELECT
      m.team_id AS r_team_id,
      ROUND(SUM(
        m.multiplier * 2 + LEAST(bo.consecutive_days, 7)
      )::NUMERIC, 1) AS r_pts_per_hour
    FROM team_corridor_multipliers(p_city_id) m
    JOIN base_ownership bo ON bo.base_id = m.base_id
    GROUP BY m.team_id;
END;
$$;

CREATE OR REPLACE FUNCTION compute_player_pts_per_hour(p_city_id TEXT)
RETURNS TABLE (r_player_id UUID, r_pts_per_hour NUMERIC)
LANGUAGE plpgsql STABLE AS $$
BEGIN
  -- Team-member players: use team corridor multipliers
  RETURN QUERY
    SELECT
      bo.captured_by AS r_player_id,
      ROUND(SUM(
        m.multiplier * 2 + LEAST(bo.consecutive_days, 7)
      )::NUMERIC, 1) AS r_pts_per_hour
    FROM team_corridor_multipliers(p_city_id) m
    JOIN base_ownership bo ON bo.base_id = m.base_id
    WHERE bo.captured_by IS NOT NULL
    GROUP BY bo.captured_by;

  -- Solo players (no team): use solo corridor multipliers
  RETURN QUERY
    SELECT
      s.player_id AS r_player_id,
      ROUND(SUM(
        s.multiplier * 2 + LEAST(bo.consecutive_days, 7)
      )::NUMERIC, 1) AS r_pts_per_hour
    FROM solo_corridor_multipliers(p_city_id) s
    JOIN base_ownership bo ON bo.base_id = s.base_id
    GROUP BY s.player_id;
END;
$$;

CREATE OR REPLACE FUNCTION compute_team_pts_per_hour_global()
RETURNS TABLE (r_team_id UUID, r_pts_per_hour NUMERIC)
LANGUAGE plpgsql STABLE AS $$
DECLARE v_city TEXT;
BEGIN
  FOR v_city IN SELECT id FROM cities LOOP
    RETURN QUERY SELECT * FROM compute_team_pts_per_hour(v_city);
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION compute_player_pts_per_hour_global()
RETURNS TABLE (r_player_id UUID, r_pts_per_hour NUMERIC)
LANGUAGE plpgsql STABLE AS $$
DECLARE v_city TEXT;
BEGIN
  FOR v_city IN SELECT id FROM cities LOOP
    RETURN QUERY SELECT * FROM compute_player_pts_per_hour(v_city);
  END LOOP;
END;
$$;

-- ── check_and_award_stickers (from 063) ───────────────────────────────────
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
  v_revenge_count  INT;
  v_koth_captures  INT;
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

  -- Max corridor size
  v_corridor_max := 1;
  IF v_player.team_id IS NOT NULL THEN
    SELECT COALESCE(MAX(component_size), 1) INTO v_corridor_max
    FROM (
      SELECT COUNT(*) AS component_size
      FROM base_ownership
      WHERE team_id = v_player.team_id
      GROUP BY team_id
    ) sub;
  END IF;

  -- Battle stats
  v_battle_wins := COALESCE(v_player.battle_wins, 0);
  v_battle_losses := COALESCE(v_player.battle_losses, 0);

  -- Trophy count
  SELECT COUNT(*) INTO v_trophy_count FROM trophies WHERE player_id = p_player_id;

  -- Visit count (unique bases visited)
  SELECT COUNT(DISTINCT base_id) INTO v_visit_count
  FROM visit_bonuses WHERE player_id = p_player_id;

  -- Revenge count: captures where the player retook a base that was taken from them
  SELECT COUNT(*) INTO v_revenge_count
  FROM capture_events ce
  WHERE ce.attacker_id = p_player_id
    AND ce.outcome = 'success'
    AND EXISTS (
      SELECT 1 FROM capture_events prev
      WHERE prev.base_id = ce.base_id
        AND prev.outcome = 'success'
        AND prev.attacker_id != p_player_id
        AND prev.started_at < ce.started_at
        AND prev.started_at > ce.started_at - INTERVAL '7 days'
    );

  -- KotH captures: captures on King of the Hill bases
  SELECT COUNT(*) INTO v_koth_captures
  FROM capture_events ce
  WHERE ce.attacker_id = p_player_id
    AND ce.outcome = 'success'
    AND EXISTS (
      SELECT 1 FROM koth_bases kb
      JOIN seasons s ON s.id = kb.season_id AND s.ended_at IS NULL
      WHERE kb.base_id = ce.base_id
    );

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

  -- Territory
  IF v_revenge_count >= 1  THEN v_new_stickers := v_new_stickers || 's24'; END IF;
  IF v_koth_captures >= 1  THEN v_new_stickers := v_new_stickers || 's27'; END IF;

  -- Season & competition
  IF v_trophy_count >= 1   THEN v_new_stickers := v_new_stickers || 's29'; END IF;
  IF v_battle_wins >= 1    THEN v_new_stickers := v_new_stickers || 's31'; END IF;
  IF v_battle_wins >= 10 AND v_battle_losses = 0
                           THEN v_new_stickers := v_new_stickers || 's32'; END IF;

  -- Visits (s33 AND s34)
  IF v_visit_count >= 1    THEN v_new_stickers := v_new_stickers || 's33'; END IF;
  IF v_visit_count >= 10   THEN v_new_stickers := v_new_stickers || 's34'; END IF;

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


COMMIT;
