REVOKE SELECT ON TABLE public.whatsapp_config FROM anon, authenticated;
GRANT SELECT (
  id, user_id, phone_number_id, waba_id, status, connected_at, created_at,
  updated_at, registered_at, subscribed_apps_at, last_registration_error,
  account_id, mirror_inbound_media
) ON TABLE public.whatsapp_config TO authenticated;

REVOKE SELECT, INSERT, UPDATE ON TABLE public.ai_configs FROM anon, authenticated;
GRANT SELECT (
  id, account_id, created_by, provider, model, system_prompt, is_active,
  auto_reply_enabled, auto_reply_max_per_conversation, created_at, updated_at,
  handoff_agent_id, base_url
) ON TABLE public.ai_configs TO authenticated;

REVOKE SELECT, INSERT, UPDATE ON TABLE public.webhook_endpoints FROM anon, authenticated;
GRANT SELECT (
  id, account_id, created_by, url, events, is_active, last_delivery_at,
  failure_count, created_at
) ON TABLE public.webhook_endpoints TO authenticated;
