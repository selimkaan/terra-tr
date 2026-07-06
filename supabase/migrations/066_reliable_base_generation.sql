-- 066: Reliable base generation — pending claim state, failure retry, no permanent 'empty' on error.
--
-- Fixes the "finding bases does not work" bug:
--   1. Overpass rate-limits/errors used to mark a region 'empty' forever (for the
--      season), silently killing base generation in that cell. 'empty' is now
--      reserved for a genuine 0-feature response; API failures become 'failed'
--      and retry after a 5-minute cooldown.
--   2. There was no in-flight state, so every /v1/bases request re-spawned a
--      generator while one was already running. 'pending' + an atomic claim RPC
--      guarantee exactly one generator per cell.

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. Allow 'pending' status on regions
-- ─────────────────────────────────────────────────────────────────────────────

ALTER TABLE regions DROP CONSTRAINT IF EXISTS regions_status_check;
ALTER TABLE regions ADD CONSTRAINT regions_status_check
  CHECK (status IN ('pending', 'active', 'failed', 'empty'));

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. Atomic claim — returns TRUE for exactly one caller per (cell, season).
--    Stale rows are reclaimable: failed after 5 min, pending after 10 min
--    (a pending row older than that means the generator crashed).
-- ─────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION claim_region_generation(p_geohash TEXT)
RETURNS BOOLEAN LANGUAGE plpgsql AS $$
DECLARE
  v_season UUID;
  v_rows INT;
BEGIN
  SELECT id INTO v_season FROM seasons
  WHERE ended_at IS NULL
  ORDER BY started_at DESC LIMIT 1;
  IF v_season IS NULL THEN
    RETURN FALSE;
  END IF;

  DELETE FROM regions
  WHERE geohash = p_geohash AND season_id = v_season
    AND (   (status = 'failed'  AND generated_at < NOW() - INTERVAL '5 minutes')
         OR (status = 'pending' AND generated_at < NOW() - INTERVAL '10 minutes'));

  INSERT INTO regions (geohash, season_id, status, base_count, generated_at)
  VALUES (p_geohash, v_season, 'pending', 0, NOW())
  ON CONFLICT (geohash, season_id) DO NOTHING;

  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows > 0;
END;
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 3. region_needs_generation — in-flight pending suppresses regeneration;
--    failed suppresses only during its cooldown window.
-- ─────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION region_needs_generation(p_geohash TEXT)
RETURNS BOOLEAN LANGUAGE sql STABLE AS $$
  SELECT NOT EXISTS(
    SELECT 1 FROM regions r
    JOIN seasons s ON s.id = r.season_id AND s.ended_at IS NULL
    WHERE r.geohash = p_geohash
      AND (   r.status IN ('active', 'empty')
           OR (r.status = 'pending' AND r.generated_at >= NOW() - INTERVAL '10 minutes')
           OR (r.status = 'failed'  AND r.generated_at >= NOW() - INTERVAL '5 minutes'))
  );
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 4. Is a cell currently generating? (Used to show "Discovering bases..." to
--    players who did not trigger the generation themselves.)
-- ─────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION region_is_generating(p_geohash TEXT)
RETURNS BOOLEAN LANGUAGE sql STABLE AS $$
  SELECT EXISTS(
    SELECT 1 FROM regions r
    JOIN seasons s ON s.id = r.season_id AND s.ended_at IS NULL
    WHERE r.geohash = p_geohash
      AND r.status = 'pending'
      AND r.generated_at >= NOW() - INTERVAL '10 minutes'
  );
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 5. One-time heal: drop all 'empty' region records so cells that were
--    wrongly marked empty by past rate-limit errors regenerate on next visit.
--    Genuinely empty cells simply re-verify once (one cheap Overpass query).
-- ─────────────────────────────────────────────────────────────────────────────

DELETE FROM regions WHERE status = 'empty';
