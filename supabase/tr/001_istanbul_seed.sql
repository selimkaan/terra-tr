-- Terra.tr (TÜRKİYE'YE ÖZEL) — ana repodaki supabase/migrations klasörüne GİRMEZ.
-- Türkiye Supabase projesinde, tüm migration'lar uygulandıktan sonra çalıştırıldı.
--
-- 1) İstanbul şehrini ve 1. sezonunu ekler. id, backend'in Nominatim (en) ile
--    üreteceği slug ile aynıdır: "Istanbul" + "TR" -> istanbul-tr.
--    Böylece İstanbul'da açılan uygulama yeni şehir yaratmadan buraya bağlanır.

INSERT INTO cities (id, name, country, timezone, lat, lon)
VALUES ('istanbul-tr', 'Istanbul', 'TR', 'Europe/Istanbul', 41.0082, 28.9784)
ON CONFLICT (id) DO NOTHING;

INSERT INTO seasons (city_id, season_num, started_at)
VALUES ('istanbul-tr', 1, NOW())
ON CONFLICT (city_id, season_num) DO NOTHING;

-- 2) Sadece migration 001 için eklenmiş Palo Alto satırı, hiçbir şeye bağlı
--    değilse silinir. Böylece TR projesinde tek şehir ve tek açık sezon kalır.
DELETE FROM cities c
WHERE c.id = 'palo-alto-ca'
  AND NOT EXISTS (SELECT 1 FROM bases   WHERE city_id = c.id)
  AND NOT EXISTS (SELECT 1 FROM seasons WHERE city_id = c.id)
  AND NOT EXISTS (SELECT 1 FROM players WHERE city_id = c.id);
