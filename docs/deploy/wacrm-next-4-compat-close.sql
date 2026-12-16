-- ============================================================
-- CRM — WACRM Next: retirar el puente y cerrar credenciales
--
-- GENERATED FILE — do not edit. Regenerate with:
--   ./scripts/deploy/build-wacrm-next.sh
--
-- Aplicar cuando NINGUNA instalacion use ya c0fbc4a contra esta base.
-- Deja el esquema exactamente como lo definen las migraciones 059 a 069.
-- Reejecutable.
-- ============================================================

DO $guard$
BEGIN
  IF to_regclass('public.conversations') IS NULL OR NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'conversations' AND column_name = 'snoozed_until') THEN
    RAISE EXCEPTION 'Este archivo solo tiene sentido con wacrm-next-2-main.sql ya aplicado';
  END IF;
END
$guard$;

DROP POLICY IF EXISTS whatsapp_config_select_compat ON public.whatsapp_config;

REVOKE SELECT ON public.ad_accounts FROM PUBLIC, anon, authenticated;

GRANT SELECT (
  id, account_id, platform, external_id, name, currency, token_expires_at,
  status, last_error, last_synced_at, created_by, created_at, updated_at, timezone
) ON public.ad_accounts TO authenticated;

REVOKE ALL ON public.ai_configs FROM PUBLIC, anon, authenticated;

GRANT SELECT (id, account_id, is_active, auto_reply_enabled) ON public.ai_configs TO authenticated;

REVOKE SELECT ON public.call_sessions FROM PUBLIC, anon, authenticated;

GRANT SELECT (id, account_id, conversation_id, contact_id, status, direction, ring_user_ids,
  answered_by, answered_at, ended_at, created_at, expires_at, duration_seconds, outcome)
  ON public.call_sessions TO authenticated;

CREATE OR REPLACE FUNCTION public.audit_ai_conversation_state() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF OLD.ai_pause_reason IS NULL AND NOT OLD.ai_autoreply_disabled
     AND NEW.status = 'closed' AND OLD.status <> 'closed'
     AND NEW.assigned_agent_id IS NULL AND NOT NEW.ai_autoreply_disabled THEN
    NEW.ai_pause_reason := 'commercial_closed';
    NEW.ai_autoreply_disabled := true;
  END IF;
  IF NEW.ai_autoreply_disabled AND NEW.ai_pause_reason IS NULL THEN
    NEW.ai_pause_reason := 'manual';
  ELSIF NOT NEW.ai_autoreply_disabled THEN
    NEW.ai_pause_reason := NULL;
  END IF;

  IF NEW.ai_pause_reason IS DISTINCT FROM OLD.ai_pause_reason
     OR NEW.ai_autoreply_disabled IS DISTINCT FROM OLD.ai_autoreply_disabled THEN
    NEW.ai_paused_at := CASE WHEN NEW.ai_autoreply_disabled THEN now() END;
    NEW.ai_paused_by := CASE WHEN NEW.ai_autoreply_disabled THEN auth.uid() END;
    INSERT INTO public.ai_conversation_state_events
      (account_id, conversation_id, previous_reason, next_reason, actor_user_id)
    VALUES (NEW.account_id, NEW.id, OLD.ai_pause_reason, NEW.ai_pause_reason, auth.uid());
  END IF;
  RETURN NEW;
END;
$$;

NOTIFY pgrst, 'reload schema';
