-- 069: Make realtime publication membership explicit + retire duplicate cron.
--
-- 1. Mobile subscribes to postgres_changes on base_ownership (map refresh),
--    notifications (badge), and team_chat_messages (chat). Those tables must be
--    in the supabase_realtime publication — until now that was only ever done
--    in the dashboard, so a fresh environment would silently have no live
--    updates. Add them idempotently.
--
-- 2. visit_bonuses had two competing cleanup jobs: archive-visit-bonuses
--    (045, deletes >90 days, daily) and purge-visit-bonuses (064, deletes
--    >12 months, weekly). The 90-day job made the 12-month policy dead code.
--    Keep the 064 policy, retire the 045 job.

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. Realtime publication membership (idempotent)
-- ─────────────────────────────────────────────────────────────────────────────

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'base_ownership'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE base_ownership;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'notifications'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE notifications;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'team_chat_messages'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE team_chat_messages;
  END IF;
END;
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. Retire the duplicate visit_bonuses cleaner (064's 12-month policy wins)
-- ─────────────────────────────────────────────────────────────────────────────

DO $$ BEGIN PERFORM cron.unschedule('archive-visit-bonuses'); EXCEPTION WHEN OTHERS THEN NULL; END $$;
