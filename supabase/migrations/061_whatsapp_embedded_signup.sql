-- ============================================================
-- 061_whatsapp_embedded_signup
--
-- Meta Embedded Signup (Tech Provider onboarding). An account admin can
-- now connect WhatsApp through Meta's popup instead of pasting a Phone
-- Number ID, WABA ID and token: POST /api/whatsapp/embedded-signup
-- exchanges the popup's one-time code for the customer's business token
-- and saves the number through the same path as the manual form.
--
-- New columns on whatsapp_config, all written only by that route:
--   connection_method  'manual' (settings form) or 'embedded' (popup).
--   business_id        The customer's Meta business portfolio id.
--   two_step_pin       The two-step verification PIN the server generated
--                      for POST /register, AES-256-GCM encrypted with
--                      ENCRYPTION_KEY like access_token. Needed to
--                      re-register the number later; the customer never
--                      sees it.
--   token_expires_at   When the business token expires, from
--                      /debug_token. NULL = never expires.
--
-- RLS is unchanged: the existing whatsapp_config policies cover the new
-- columns.
--
-- Idempotent — safe to re-run.
-- ============================================================

ALTER TABLE whatsapp_config
  ADD COLUMN IF NOT EXISTS connection_method TEXT NOT NULL DEFAULT 'manual',
  ADD COLUMN IF NOT EXISTS business_id TEXT,
  ADD COLUMN IF NOT EXISTS two_step_pin TEXT,
  ADD COLUMN IF NOT EXISTS token_expires_at TIMESTAMPTZ;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'whatsapp_config_connection_method_check'
      AND conrelid = 'public.whatsapp_config'::regclass
  ) THEN
    ALTER TABLE whatsapp_config
      ADD CONSTRAINT whatsapp_config_connection_method_check
      CHECK (connection_method IN ('manual', 'embedded'));
  END IF;
END $$;

COMMENT ON COLUMN whatsapp_config.connection_method IS
  'How the number was connected: manual (settings form) or embedded (Meta Embedded Signup).';
COMMENT ON COLUMN whatsapp_config.business_id IS
  'Customer''s Meta business portfolio id, from Embedded Signup. NULL for manual connections.';
COMMENT ON COLUMN whatsapp_config.two_step_pin IS
  'Encrypted two-step verification PIN the server set via POST /register during Embedded Signup.';
COMMENT ON COLUMN whatsapp_config.token_expires_at IS
  'Expiry of the Embedded Signup business token from /debug_token. NULL = never expires.';
