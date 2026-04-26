-- Terra — Add push token column to players
-- Migration: 005

ALTER TABLE players ADD COLUMN IF NOT EXISTS push_token TEXT;

-- Cron: trigger morning summary Edge Function at 15:45 UTC (07:45 PST)
SELECT cron.schedule(
  'morning-summary',
  '45 15 * * *',
  $$
  SELECT net.http_post(
    url := current_setting('app.supabase_functions_url') || '/morning-summary',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || current_setting('app.service_role_key')
    ),
    body := '{}'::jsonb
  )
  $$
);
