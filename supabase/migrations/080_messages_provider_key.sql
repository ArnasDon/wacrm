-- ============================================================
-- 080_messages_provider_key
--
-- Provider-neutral message addressing for the WhatsApp Cloud API →
-- WhatsApp Web (Baileys) migration:
--
--   provider              'cloud_api' (default) or 'baileys' — which
--                         transport carried this row.
--   whatsapp_message_key  Baileys message key (remoteJid, id, fromMe,
--                         participant) as JSONB. Cloud API rows leave it
--                         NULL; Baileys rows keep it so reactions, quotes
--                         and later edits/revokes can address the
--                         original message.
--
-- `message_id` stays the provider message id (Meta wamid or Baileys key
-- id), so every existing query, unique index and the public API contract
-- are unchanged. A partial expression index supports lookup by the key's
-- id for Baileys rows.
--
-- Grants and RLS are unchanged: the existing messages policies and the
-- table-level grants from 064/066 cover the new columns.
--
-- Idempotent — safe to re-run.
-- ============================================================

ALTER TABLE messages
  ADD COLUMN IF NOT EXISTS whatsapp_message_key JSONB,
  ADD COLUMN IF NOT EXISTS provider TEXT NOT NULL DEFAULT 'cloud_api';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'messages_provider_check'
      AND conrelid = 'messages'::regclass
  ) THEN
    ALTER TABLE messages
      ADD CONSTRAINT messages_provider_check
      CHECK (provider IN ('cloud_api', 'baileys'));
  END IF;
END $$;

COMMENT ON COLUMN messages.whatsapp_message_key IS
  'Baileys message key ({remoteJid, id, fromMe, participant?}) for WhatsApp '
  'Web rows; NULL for Cloud API rows.';
COMMENT ON COLUMN messages.provider IS
  'Provider that carried this message: cloud_api (default) or baileys.';

CREATE INDEX IF NOT EXISTS idx_messages_whatsapp_message_key_id
  ON messages ((whatsapp_message_key ->> 'id'))
  WHERE whatsapp_message_key IS NOT NULL;
