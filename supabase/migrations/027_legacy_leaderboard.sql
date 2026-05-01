-- Migration: 027
-- Description: Legacy leaderboard views — trophy-based standings.
--   legacy_player_standings: each player's most_efficient trophy count.
--   legacy_team_standings:   each team's district_champions trophy count.
--   These back the new /leaderboard/legacy/* endpoints and the trophy
--   count badges on existing seasonal leaderboard rows.

CREATE OR REPLACE VIEW legacy_player_standings AS
SELECT
  p.id,
  p.username,
  p.city_id,
  p.team_id,
  t.name  AS team_name,
  t.color AS team_color,
  COUNT(tr.id)::INT AS trophy_count
FROM players p
LEFT JOIN teams t ON t.id = p.team_id
LEFT JOIN trophies tr ON tr.player_id = p.id AND tr.type = 'most_efficient'
GROUP BY p.id, p.username, p.city_id, p.team_id, t.name, t.color;

CREATE OR REPLACE VIEW legacy_team_standings AS
SELECT
  t.id,
  t.name,
  t.color,
  t.city_id,
  t.member_count,
  COUNT(tr.id)::INT AS trophy_count
FROM teams t
LEFT JOIN trophies tr ON tr.team_id = t.id AND tr.type = 'district_champions'
GROUP BY t.id, t.name, t.color, t.city_id, t.member_count;
