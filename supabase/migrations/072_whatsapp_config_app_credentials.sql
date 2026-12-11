ALTER TABLE whatsapp_config ADD COLUMN IF NOT EXISTS app_id TEXT;
ALTER TABLE whatsapp_config ADD COLUMN IF NOT EXISTS app_secret TEXT;

ALTER TABLE whatsapp_config DROP CONSTRAINT IF EXISTS whatsapp_config_app_id_digits;
ALTER TABLE whatsapp_config
  ADD CONSTRAINT whatsapp_config_app_id_digits CHECK (app_id IS NULL OR app_id ~ '^[0-9]{1,32}$');

CREATE INDEX IF NOT EXISTS idx_whatsapp_config_waba_id ON whatsapp_config (waba_id);

REVOKE INSERT, UPDATE ON whatsapp_config FROM anon, authenticated;
GRANT UPDATE (mirror_inbound_media) ON whatsapp_config TO authenticated;
