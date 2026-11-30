-- ============================================================
-- AG LABS 9001 — WhatsApp provider per account (Evolution API)
-- ============================================================
-- See docs/aglabs/adr/0001-evolution-api-como-provedor.md.
--
-- An account connects WhatsApp either through Meta's Cloud API (the
-- upstream default) or through an Evolution API instance (QR code).
--
--   provider                  'meta' | 'evolution', default 'meta'.
--   evolution_instance        Evolution instance name, one per account.
--   evolution_webhook_secret  Per-instance secret the inbound webhook
--                             checks; encrypted at rest with the same
--                             encrypt()/decrypt() as access_token.
--
-- Evolution rows reuse the existing columns so upstream code keeps
-- working unchanged:
--   phone_number_id = 'evo:' || evolution_instance  (keeps the UNIQUE
--                     constraint and the webhook's account lookup)
--   access_token    = the instance's Evolution API key, encrypted.
--
-- Existing rows become provider = 'meta' and are otherwise untouched.
-- ============================================================

ALTER TABLE whatsapp_config
  ADD COLUMN IF NOT EXISTS provider TEXT NOT NULL DEFAULT 'meta',
  ADD COLUMN IF NOT EXISTS evolution_instance TEXT,
  ADD COLUMN IF NOT EXISTS evolution_webhook_secret TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'whatsapp_config_provider_check'
      AND conrelid = 'whatsapp_config'::regclass
  ) THEN
    ALTER TABLE whatsapp_config
      ADD CONSTRAINT whatsapp_config_provider_check
      CHECK (provider IN ('meta', 'evolution'));
  END IF;

  -- Each provider's rows carry exactly the fields that provider needs,
  -- so a half-configured row cannot exist.
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'whatsapp_config_provider_fields_check'
      AND conrelid = 'whatsapp_config'::regclass
  ) THEN
    ALTER TABLE whatsapp_config
      ADD CONSTRAINT whatsapp_config_provider_fields_check
      CHECK (
        (
          provider = 'meta'
          AND evolution_instance IS NULL
          AND evolution_webhook_secret IS NULL
          AND phone_number_id NOT LIKE 'evo:%'
        )
        OR (
          provider = 'evolution'
          AND evolution_instance ~ '^[a-z0-9][a-z0-9-]{2,62}$'
          AND evolution_webhook_secret IS NOT NULL
          AND phone_number_id = 'evo:' || evolution_instance
        )
      );
  END IF;
END $$;

COMMENT ON COLUMN whatsapp_config.provider IS
  'AG LABS: WhatsApp connection provider for the account: meta (Cloud API) or evolution (Evolution API, QR code).';
COMMENT ON COLUMN whatsapp_config.evolution_instance IS
  'AG LABS: Evolution API instance name; phone_number_id is evo:<instance>.';
COMMENT ON COLUMN whatsapp_config.evolution_webhook_secret IS
  'AG LABS: encrypted per-instance secret checked by the Evolution inbound webhook.';

-- Assert the outcome: IF NOT EXISTS guards turn a typo into a silent no-op.
DO $$
BEGIN
  IF (
    SELECT count(*) FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'whatsapp_config'
      AND column_name IN ('provider', 'evolution_instance', 'evolution_webhook_secret')
  ) <> 3 THEN
    RAISE EXCEPTION '9001_aglabs_whatsapp_provider: whatsapp_config provider columns are missing';
  END IF;
END $$;
