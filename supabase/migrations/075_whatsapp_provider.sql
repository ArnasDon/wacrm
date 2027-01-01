-- ============================================================
-- 075_whatsapp_provider
--
-- First schema step of the WhatsApp Cloud API → WhatsApp Web
-- (Baileys) migration. Per-account provider selection lives on
-- whatsapp_config so both providers coexist and an account can be
-- rolled back by flipping one column:
--
--   provider = 'cloud_api'  (default — every existing Meta account)
--   provider = 'baileys'    (opt-in WhatsApp Web session)
--
-- A Baileys account has no Meta phone_number_id or access_token, so
-- both columns become nullable. The one-account-per-phone_number_id
-- rule still holds for Cloud API rows through a partial unique index
-- (NULLs never collide); UNIQUE(account_id) — one number per account —
-- is unchanged.
--
-- `provider` is not a secret, so members keep read access through a
-- column-level grant matching 074; the secret columns stay hidden and
-- members still cannot write any whatsapp_config column except
-- mirror_inbound_media (067).
--
-- Idempotent — safe to re-run.
-- ============================================================

-- 1. provider column + CHECK
ALTER TABLE whatsapp_config
  ADD COLUMN IF NOT EXISTS provider TEXT NOT NULL DEFAULT 'cloud_api';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'whatsapp_config_provider_check'
      AND conrelid = 'whatsapp_config'::regclass
  ) THEN
    ALTER TABLE whatsapp_config
      ADD CONSTRAINT whatsapp_config_provider_check
      CHECK (provider IN ('cloud_api', 'baileys'));
  END IF;
END $$;

COMMENT ON COLUMN whatsapp_config.provider IS
  'WhatsApp provider for this account: cloud_api (Meta official Cloud API, '
  'default) or baileys (WhatsApp Web session owned by the worker). Flipping '
  'it back to cloud_api is the rollback path.';

-- 2. Meta-only columns are optional for Baileys rows
ALTER TABLE whatsapp_config
  ALTER COLUMN phone_number_id DROP NOT NULL,
  ALTER COLUMN access_token DROP NOT NULL;

COMMENT ON COLUMN whatsapp_config.phone_number_id IS
  'Meta Cloud API phone number id — the inbound webhook routing key. '
  'Required for cloud_api rows, NULL for baileys rows.';
COMMENT ON COLUMN whatsapp_config.access_token IS
  'Encrypted Meta Cloud API access token. Required for cloud_api rows, '
  'NULL for baileys rows.';

-- 3. One account per phone_number_id still holds — for non-NULL values.
--    Postgres has no "DROP CONSTRAINT IF EXISTS ... then create index"
--    guard issue: both statements are individually idempotent.
ALTER TABLE whatsapp_config
  DROP CONSTRAINT IF EXISTS whatsapp_config_phone_number_id_key;

CREATE UNIQUE INDEX IF NOT EXISTS uq_whatsapp_config_phone_number_id
  ON whatsapp_config (phone_number_id)
  WHERE phone_number_id IS NOT NULL;

-- 4. provider is non-secret: members can read it, only the service role
--    can change it (074 hides the secret columns; 067 owns writes).
GRANT SELECT (provider) ON TABLE public.whatsapp_config TO authenticated;
