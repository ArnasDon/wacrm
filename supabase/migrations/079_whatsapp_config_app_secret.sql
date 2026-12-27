-- Per-account encrypted Meta App Secret for webhook X-Hub-Signature-256 verification.
ALTER TABLE whatsapp_config
  ADD COLUMN IF NOT EXISTS app_secret TEXT;
