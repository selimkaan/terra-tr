-- BUNU SEN ÇALIŞTIR (Supabase paneli -> SQL Editor). Ben çalıştırmadım, çünkü gizli anahtar.
-- 1) Panel -> Project Settings -> API Keys -> "Legacy API keys" -> service_role -> Reveal -> kopyala
-- 2) Aşağıdaki BURAYA_SERVICE_ROLE_KEY yazısını o değerle değiştir, Run'a bas.
-- 3) Bu dosyaya anahtarı kaydetme / repoya koyma.
SELECT vault.create_secret('BURAYA_SERVICE_ROLE_KEY', 'terra_service_role_key', 'morning-summary cron icin');
-- Kontrol (anahtarı göstermez, sadece var mı diye bakar):
SELECT name, created_at FROM vault.secrets WHERE name = 'terra_service_role_key';
