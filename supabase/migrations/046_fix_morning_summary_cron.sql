-- Migration: 046
-- Description: Fix morning summary cron to run hourly (city-aware).
--   The Edge Function now checks which cities are at local 07:45 and only
--   sends to those players. Running hourly ensures every timezone gets hit.
--   Previously was fixed at 15:45 UTC (only correct for US Pacific).

SELECT cron.unschedule('morning-summary');

SELECT cron.schedule(
  'morning-summary',
  '45 * * * *',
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
