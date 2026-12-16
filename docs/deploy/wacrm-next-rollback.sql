-- ============================================================
-- CRM — WACRM Next: volver a la imagen anterior (c0fbc4a)
--
-- GENERATED FILE — do not edit. Regenerate with:
--   ./scripts/deploy/build-wacrm-next.sh
--
-- Prepara la base para volver a desplegar c0fbc4a SIN deshacer la 059 a
-- 069 y sin perder datos. Ejecutarlo justo antes de cambiar la imagen.
--
-- 1. Abre el mismo puente que wacrm-next-3-compat-open.sql.
-- 2. Reabre los chats pospuestos: la imagen anterior no tiene el cron que
--    los devuelve a la bandeja y se quedarian escondidos.
-- 3. Pasa a los supervisores a agente: la imagen anterior no conoce el
--    rol y los dejaria fuera. El resultado que muestra el editor es la
--    lista de afectados: GUARDARLA para devolverles el rol despues.
--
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

-- Credencial de WhatsApp legible por el equipo, como hasta la 058.
DROP POLICY IF EXISTS whatsapp_config_select_compat ON public.whatsapp_config;
CREATE POLICY whatsapp_config_select_compat ON public.whatsapp_config FOR SELECT TO authenticated
  USING (public.is_account_member(account_id));

-- Privilegios de tabla de la 058. Las politicas RLS siguen mandando.
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_configs TO authenticated;
GRANT SELECT ON public.ad_accounts, public.call_sessions TO authenticated;

-- Cerrar un chat deja de pausar la IA: c0fbc4a no sabe reanudarla sola.
-- La version nueva funciona igual con o sin esa marca.
CREATE OR REPLACE FUNCTION public.audit_ai_conversation_state() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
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
UPDATE public.conversations SET ai_autoreply_disabled = false
WHERE ai_autoreply_disabled AND ai_pause_reason = 'commercial_closed';

UPDATE public.conversations SET status = 'open', snoozed_until = NULL
WHERE status = 'pending' AND snoozed_until IS NOT NULL;

DELETE FROM public.account_invitations WHERE role = 'supervisor' AND accepted_at IS NULL;

NOTIFY pgrst, 'reload schema';

UPDATE public.profiles SET account_role = 'agent' WHERE account_role = 'supervisor'
RETURNING user_id, account_id, 'era supervisor' AS nota;
