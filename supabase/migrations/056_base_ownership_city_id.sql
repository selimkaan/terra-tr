-- 056: Add city_id to base_ownership for Realtime subscription filtering.
--
-- Problem: Supabase Realtime can only filter on columns of the subscribed table.
-- base_ownership has no city_id — the city lives on the bases table via base_id.
-- Every client receives ALL ownership changes globally, causing 10k WebSocket
-- messages + 10k HTTP refetches per capture at scale.
--
-- Fix: Denormalize city_id onto base_ownership, keep it in sync via trigger,
-- then mobile can filter: { filter: "city_id=eq.palo-alto-ca" }.

-- 1. Add the column (nullable initially for backfill)
ALTER TABLE base_ownership ADD COLUMN IF NOT EXISTS city_id TEXT;

-- 2. Backfill from bases table
UPDATE base_ownership bo
SET city_id = b.city_id
FROM bases b
WHERE bo.base_id = b.id;

-- 3. Trigger to auto-populate city_id on INSERT (covers admin approve, seed scripts, tools)
CREATE OR REPLACE FUNCTION set_base_ownership_city_id()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city_id IS NULL THEN
    SELECT b.city_id INTO NEW.city_id
    FROM bases b WHERE b.id = NEW.base_id;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_base_ownership_city_id
  BEFORE INSERT ON base_ownership
  FOR EACH ROW EXECUTE FUNCTION set_base_ownership_city_id();

-- 4. Index for the Realtime filter and any city-scoped queries
CREATE INDEX IF NOT EXISTS idx_base_ownership_city_id ON base_ownership (city_id);
