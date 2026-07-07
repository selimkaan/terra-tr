-- Terra 073: drop permissive chat insert RLS policy (chat goes through backend only).
BEGIN;
DROP POLICY IF EXISTS chat_team_insert ON team_chat_messages;
COMMIT;
