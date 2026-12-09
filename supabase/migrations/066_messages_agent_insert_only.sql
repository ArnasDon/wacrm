DROP POLICY IF EXISTS "Service role can insert messages" ON messages;
DROP POLICY IF EXISTS messages_modify ON messages;
DROP POLICY IF EXISTS messages_insert_own_agent ON messages;

CREATE POLICY messages_insert_own_agent ON messages
  FOR INSERT TO authenticated
  WITH CHECK (
    sender_type = 'agent'
    AND sender_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM conversations c
      WHERE c.id = messages.conversation_id
        AND is_account_member(c.account_id, 'agent')
    )
  );

REVOKE UPDATE, DELETE ON messages FROM anon, authenticated;
