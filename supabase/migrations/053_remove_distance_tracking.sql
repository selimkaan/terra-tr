-- 053: Remove distance tracking
-- Distance walked is no longer tracked (design-decisions.md §20).
-- Walking stickers (s08-s12) and most_distance season award are dead code.
-- The distance_walked_m column stays for now (always 0) — can be dropped later.

-- ── 1. Replace sticker RPC — remove walking milestone checks ──────────────────

CREATE OR REPLACE FUNCTION check_and_award_stickers(p_player_id UUID)
RETURNS JSON LANGUAGE plpgsql AS $$
DECLARE
  v_player       RECORD;
  v_new_stickers TEXT[] := '{}';
  v_capture_count INT;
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

  -- ── Evaluate each sticker ─────────────────────────────────────────────────

  -- Capture milestones
  IF v_capture_count >= 1   THEN v_new_stickers := v_new_stickers || 's01'; END IF;
  IF v_capture_count >= 5   THEN v_new_stickers := v_new_stickers || 's02'; END IF;
  IF v_capture_count >= 10  THEN v_new_stickers := v_new_stickers || 's03'; END IF;
  IF v_capture_count >= 25  THEN v_new_stickers := v_new_stickers || 's04'; END IF;
  IF v_capture_count >= 50  THEN v_new_stickers := v_new_stickers || 's05'; END IF;
  IF v_capture_count >= 100 THEN v_new_stickers := v_new_stickers || 's06'; END IF;
  IF v_capture_count >= 500 THEN v_new_stickers := v_new_stickers || 's07'; END IF;

  -- (Walking stickers s08-s12 removed — distance tracking removed in §20)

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

-- ── 2. Replace season awards function — remove most_distance award ────────

CREATE OR REPLACE FUNCTION compute_season_awards(p_season_id UUID, p_city_id TEXT) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  v_rec RECORD;
BEGIN
  -- Most captures
  SELECT attacker_id AS pid, COUNT(*) AS val INTO v_rec
  FROM capture_events
  WHERE season_id = p_season_id AND outcome = 'success'
  GROUP BY attacker_id ORDER BY val DESC LIMIT 1;
  IF v_rec IS NOT NULL THEN
    INSERT INTO season_awards (season_id, city_id, category, player_id, value)
    VALUES (p_season_id, p_city_id, 'most_captures', v_rec.pid, v_rec.val)
    ON CONFLICT (season_id, city_id, category) DO NOTHING;
  END IF;

  -- Longest hold (max consecutive_days at season end)
  SELECT bo.captured_by AS pid, MAX(bo.consecutive_days) AS val INTO v_rec
  FROM base_ownership bo
  JOIN bases b ON b.id = bo.base_id
  WHERE b.city_id = p_city_id AND bo.captured_by IS NOT NULL
  GROUP BY bo.captured_by ORDER BY val DESC LIMIT 1;
  IF v_rec IS NOT NULL THEN
    INSERT INTO season_awards (season_id, city_id, category, player_id, value)
    VALUES (p_season_id, p_city_id, 'longest_hold', v_rec.pid, v_rec.val)
    ON CONFLICT (season_id, city_id, category) DO NOTHING;
  END IF;

  -- (most_distance removed — distance tracking removed in §20)

  -- Most fortifications (count from base_history)
  SELECT player_id AS pid, COUNT(*) AS val INTO v_rec
  FROM base_history
  WHERE season_id = p_season_id AND action = 'fortified'
  GROUP BY player_id ORDER BY val DESC LIMIT 1;
  IF v_rec IS NOT NULL THEN
    INSERT INTO season_awards (season_id, city_id, category, player_id, value)
    VALUES (p_season_id, p_city_id, 'most_fortifications', v_rec.pid, v_rec.val)
    ON CONFLICT (season_id, city_id, category) DO NOTHING;
  END IF;
END;
$$;

-- ── 3. Update season_awards CHECK constraint — remove most_distance ───────

ALTER TABLE season_awards DROP CONSTRAINT IF EXISTS season_awards_category_check;
ALTER TABLE season_awards ADD CONSTRAINT season_awards_category_check
  CHECK (category IN (
    'most_captures', 'longest_hold', 'biggest_corridor',
    'comeback_king', 'most_fortifications'
  ));

-- ── 4. Update trophies CHECK constraint — remove most_distance ────────────

ALTER TABLE trophies DROP CONSTRAINT IF EXISTS trophies_type_check;
ALTER TABLE trophies ADD CONSTRAINT trophies_type_check
  CHECK (type IN (
    'district_champions', 'global_champions', 'most_efficient',
    'most_captures', 'longest_hold', 'biggest_corridor',
    'comeback_king', 'most_fortifications'
  ));
