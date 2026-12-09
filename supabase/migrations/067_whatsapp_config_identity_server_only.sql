REVOKE INSERT, UPDATE ON whatsapp_config FROM anon, authenticated;
GRANT UPDATE (mirror_inbound_media) ON whatsapp_config TO authenticated;
