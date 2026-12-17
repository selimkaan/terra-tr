-- Terra.tr (TÜRKİYE'YE ÖZEL, ama ana repoya da önerilebilir).
-- Yeni Supabase projelerinde "ALTER DATABASE postgres SET app.*" izni yok
-- (permission denied). Bu yüzden morning-summary cron'u adresi doğrudan,
-- anahtarı da Vault'tan okur. TR projesinde UYGULANDI (17 Ara 2026).
SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname = 'morning-summary';

SELECT cron.schedule(
  'morning-summary',
  '45 * * * *',
  $cron$
  SELECT net.http_post(
    url := 'https://jineanljtifsfiadcudb.supabase.co/functions/v1/morning-summary',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || COALESCE(
        (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'terra_service_role_key' LIMIT 1),
        ''
      )
    ),
    body := '{}'::jsonb
  )
  $cron$
);
