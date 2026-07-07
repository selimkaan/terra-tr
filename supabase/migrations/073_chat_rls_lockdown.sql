-- 073: Lock down team_chat_messages writes.
--
-- The chat_team_insert RLS policy (001) let any authenticated player INSERT chat
-- rows directly via the anon key, bypassing every backend guard: they could
-- forge messages as any teammate (spoof player_id), post type='system' fake
-- broadcasts, send unbounded/empty bodies, ignore the send rate limit, and
-- flood the 50-message window to evict real team history.
--
-- The mobile app never inserts chat directly — it sends via POST /v1/chat, which
-- the backend writes with the service key (chat_service_all still covers that).
-- So we simply drop the direct-insert policy. Reads (chat_team_read) are
-- unchanged, so realtime chat still works.

DROP POLICY IF EXISTS chat_team_insert ON team_chat_messages;
