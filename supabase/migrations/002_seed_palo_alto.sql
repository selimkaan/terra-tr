-- Terra — Seed: Palo Alto, CA
-- Migration: 002
-- Description: Insert city record and 44 approved bases for Palo Alto

INSERT INTO cities (id, name, country, timezone) VALUES
  ('palo-alto-ca', 'Palo Alto', 'US', 'America/Los_Angeles')
ON CONFLICT (id) DO NOTHING;

INSERT INTO bases (id, city_id, name, type, location) VALUES
  ('pa-001', 'palo-alto-ca', 'Bell Street Park',               'park',       ST_MakePoint(-122.1427, 37.4648)::GEOGRAPHY),
  ('pa-002', 'palo-alto-ca', 'Martin Luther King Park',        'park',       ST_MakePoint(-122.1265, 37.4634)::GEOGRAPHY),
  ('pa-003', 'palo-alto-ca', 'Willow Oaks Park',               'park',       ST_MakePoint(-122.1592, 37.4608)::GEOGRAPHY),
  ('pa-004', 'palo-alto-ca', 'Seminary Oaks Park',             'park',       ST_MakePoint(-122.1654, 37.4598)::GEOGRAPHY),
  ('pa-005', 'palo-alto-ca', 'Joel Davis Park',                'park',       ST_MakePoint(-122.1323, 37.4590)::GEOGRAPHY),
  ('pa-006', 'palo-alto-ca', 'Timothy Hopkins Creekside Park', 'park',       ST_MakePoint(-122.1650, 37.4521)::GEOGRAPHY),
  ('pa-007', 'palo-alto-ca', 'Eleanor Pardee Garden',          'garden',     ST_MakePoint(-122.1423, 37.4508)::GEOGRAPHY),
  ('pa-008', 'palo-alto-ca', 'Johnson Park',                   'park',       ST_MakePoint(-122.1632, 37.4494)::GEOGRAPHY),
  ('pa-009', 'palo-alto-ca', 'Byxbee Park',                    'park',       ST_MakePoint(-122.1060, 37.4479)::GEOGRAPHY),
  ('pa-010', 'palo-alto-ca', 'Cogswell Plaza',                 'park',       ST_MakePoint(-122.1629, 37.4462)::GEOGRAPHY),
  ('pa-011', 'palo-alto-ca', 'Rinconada Garden',               'garden',     ST_MakePoint(-122.1379, 37.4450)::GEOGRAPHY),
  ('pa-012', 'palo-alto-ca', 'Heritage Park',                  'park',       ST_MakePoint(-122.1568, 37.4439)::GEOGRAPHY),
  ('pa-013', 'palo-alto-ca', 'Rinconada Park',                 'park',       ST_MakePoint(-122.1421, 37.4436)::GEOGRAPHY),
  ('pa-014', 'palo-alto-ca', 'Greer Park',                     'park',       ST_MakePoint(-122.1180, 37.4421)::GEOGRAPHY),
  ('pa-015', 'palo-alto-ca', 'Elizabeth Gamble Gardens',       'garden',     ST_MakePoint(-122.1484, 37.4400)::GEOGRAPHY),
  ('pa-016', 'palo-alto-ca', 'Henry W. Seale Park',            'park',       ST_MakePoint(-122.1185, 37.4355)::GEOGRAPHY),
  ('pa-017', 'palo-alto-ca', 'Pac 12 Plaza',                   'pedestrian', ST_MakePoint(-122.1605, 37.4322)::GEOGRAPHY),
  ('pa-018', 'palo-alto-ca', 'Peers Park',                     'park',       ST_MakePoint(-122.1472, 37.4320)::GEOGRAPHY),
  ('pa-019', 'palo-alto-ca', 'Shoreline Park',                 'park',       ST_MakePoint(-122.0849, 37.4304)::GEOGRAPHY),
  ('pa-020', 'palo-alto-ca', 'Hoover Park',                    'park',       ST_MakePoint(-122.1289, 37.4303)::GEOGRAPHY),
  ('pa-021', 'palo-alto-ca', 'Jerry Bowden Park',              'park',       ST_MakePoint(-122.1409, 37.4297)::GEOGRAPHY),
  ('pa-022', 'palo-alto-ca', 'South California Avenue',        'pedestrian', ST_MakePoint(-122.1449, 37.4262)::GEOGRAPHY),
  ('pa-023', 'palo-alto-ca', 'Ramos Park',                     'park',       ST_MakePoint(-122.1095, 37.4260)::GEOGRAPHY),
  ('pa-024', 'palo-alto-ca', 'Cameron Park',                   'park',       ST_MakePoint(-122.1507, 37.4243)::GEOGRAPHY),
  ('pa-025', 'palo-alto-ca', 'Mayfield Park',                  'park',       ST_MakePoint(-122.1487, 37.4233)::GEOGRAPHY),
  ('pa-026', 'palo-alto-ca', 'Charleston Park',                'park',       ST_MakePoint(-122.0822, 37.4220)::GEOGRAPHY),
  ('pa-027', 'palo-alto-ca', 'Mitchell Park',                  'park',       ST_MakePoint(-122.1147, 37.4212)::GEOGRAPHY),
  ('pa-028', 'palo-alto-ca', 'Boulware Park',                  'park',       ST_MakePoint(-122.1348, 37.4212)::GEOGRAPHY),
  ('pa-029', 'palo-alto-ca', 'Sierra Vista Park',              'park',       ST_MakePoint(-122.0893, 37.4168)::GEOGRAPHY),
  ('pa-030', 'palo-alto-ca', 'Robles Park',                    'park',       ST_MakePoint(-122.1223, 37.4154)::GEOGRAPHY),
  ('pa-031', 'palo-alto-ca', 'Kite Hill Park',                 'park',       ST_MakePoint(-122.1532, 37.4153)::GEOGRAPHY),
  ('pa-032', 'palo-alto-ca', 'Lathrop Park',                   'park',       ST_MakePoint(-122.1608, 37.4150)::GEOGRAPHY),
  ('pa-033', 'palo-alto-ca', 'Packard Grove',                  'park',       ST_MakePoint(-122.1437, 37.4143)::GEOGRAPHY),
  ('pa-034', 'palo-alto-ca', 'Frenchman''s Park',              'park',       ST_MakePoint(-122.1660, 37.4141)::GEOGRAPHY),
  ('pa-035', 'palo-alto-ca', 'Thaddeus Park',                  'park',       ST_MakePoint(-122.0974, 37.4117)::GEOGRAPHY),
  ('pa-036', 'palo-alto-ca', 'Bol Park',                       'park',       ST_MakePoint(-122.1392, 37.4104)::GEOGRAPHY),
  ('pa-037', 'palo-alto-ca', 'Monroe Park',                    'park',       ST_MakePoint(-122.1167, 37.4081)::GEOGRAPHY),
  ('pa-038', 'palo-alto-ca', 'Briones Park',                   'park',       ST_MakePoint(-122.1270, 37.4073)::GEOGRAPHY),
  ('pa-039', 'palo-alto-ca', 'Del Medio Park',                 'park',       ST_MakePoint(-122.1138, 37.4071)::GEOGRAPHY),
  ('pa-040', 'palo-alto-ca', 'Stevenson Park',                 'park',       ST_MakePoint(-122.0843, 37.4044)::GEOGRAPHY),
  ('pa-041', 'palo-alto-ca', 'Fayette Park',                   'park',       ST_MakePoint(-122.1133, 37.4042)::GEOGRAPHY),
  ('pa-042', 'palo-alto-ca', 'Mora Park',                      'park',       ST_MakePoint(-122.1024, 37.4035)::GEOGRAPHY),
  ('pa-043', 'palo-alto-ca', 'Terman Park',                    'park',       ST_MakePoint(-122.1253, 37.4022)::GEOGRAPHY),
  ('pa-044', 'palo-alto-ca', 'Rengstorff Park',                'park',       ST_MakePoint(-122.0966, 37.4005)::GEOGRAPHY)
ON CONFLICT (id) DO NOTHING;

-- Initialize base_ownership rows (all neutral)
INSERT INTO base_ownership (base_id, team_id, captured_by, captured_at, lock_expires_at, consecutive_days, is_stronghold)
SELECT id, NULL, NULL, NULL, NULL, 0, FALSE
FROM bases
WHERE city_id = 'palo-alto-ca'
ON CONFLICT (base_id) DO NOTHING;

-- Seed initial season for Palo Alto (Season 1)
INSERT INTO seasons (city_id, season_num, started_at)
VALUES ('palo-alto-ca', 1, DATE_TRUNC('month', NOW()))
ON CONFLICT (city_id, season_num) DO NOTHING;
