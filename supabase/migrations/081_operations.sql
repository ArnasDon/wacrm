-- ============================================================
-- 081_operations
--
-- Lo que hace falta para operar la instalación sin mirar dentro del servidor:
--
--   1. cron_heartbeats    cuándo corrió cada tarea y cómo terminó.
--   2. audit_log          quién cambió roles, accesos y credenciales.
--   3. purge_technical_records  plazos de registros y contextos técnicos.
--   4. operations_snapshot      una lectura para la salud y las alertas.
--
-- Solo añade objetos. La aplicación desplegada antes sigue igual: las filas
-- de auditoría que cause no llevan autor cuando escribe con la clave de
-- servicio. Idempotente.
-- ============================================================

-- ------------------------------------------------------------
-- 1. Latidos (OBS-004)
-- ------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.cron_heartbeats (
  name text PRIMARY KEY CHECK (name ~ '^[a-z][a-z0-9-]{1,39}$'),
  last_run_at timestamptz NOT NULL,
  last_ok_at timestamptz,
  consecutive_failures integer NOT NULL DEFAULT 0,
  processed integer NOT NULL DEFAULT 0,
  failed integer NOT NULL DEFAULT 0,
  duration_ms integer NOT NULL DEFAULT 0,
  oldest_pending_at timestamptz
);
COMMENT ON TABLE public.cron_heartbeats IS
  'Ultima ejecucion de cada tarea programada. Una fila por tarea; el historial esta en los registros del servidor.';

ALTER TABLE public.cron_heartbeats ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.cron_heartbeats FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.cron_heartbeats TO service_role;

CREATE OR REPLACE FUNCTION public.record_cron_run(
  p_name text, p_ok boolean, p_processed integer, p_failed integer,
  p_duration_ms integer, p_oldest_pending_at timestamptz DEFAULT NULL
) RETURNS void LANGUAGE sql SET search_path = '' AS $$
  INSERT INTO public.cron_heartbeats AS h
    (name, last_run_at, last_ok_at, consecutive_failures, processed, failed, duration_ms, oldest_pending_at)
  VALUES (p_name, now(), CASE WHEN p_ok THEN now() END, CASE WHEN p_ok THEN 0 ELSE 1 END,
    p_processed, p_failed, p_duration_ms, p_oldest_pending_at)
  ON CONFLICT (name) DO UPDATE SET
    last_run_at = excluded.last_run_at,
    last_ok_at = coalesce(excluded.last_ok_at, h.last_ok_at),
    consecutive_failures = CASE WHEN p_ok THEN 0 ELSE h.consecutive_failures + 1 END,
    processed = excluded.processed,
    failed = excluded.failed,
    duration_ms = excluded.duration_ms,
    oldest_pending_at = excluded.oldest_pending_at;
$$;
REVOKE ALL ON FUNCTION public.record_cron_run(text, boolean, integer, integer, integer, timestamptz)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_cron_run(text, boolean, integer, integer, integer, timestamptz)
  TO service_role;

-- ------------------------------------------------------------
-- 2. Auditoría (OBS-006)
--
-- La escriben los disparadores, en la misma transacción que el cambio: no
-- depende de que cada ruta se acuerde. Guarda nombres de columnas sensibles,
-- nunca su valor. Nadie puede modificarla por la API.
-- ------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.audit_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  -- Sin clave foránea: el autor debe seguir constando si se borra su usuario.
  actor_user_id uuid,
  actor_name text,
  action text NOT NULL CHECK (action ~ '^[a-z_]+\.[a-z_]+$'),
  target_id text,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON COLUMN public.audit_log.actor_user_id IS
  'NULL: un proceso del sistema, o SQL ejecutado a mano.';
CREATE INDEX IF NOT EXISTS audit_log_account_created ON public.audit_log (account_id, created_at DESC);

ALTER TABLE public.audit_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.audit_log FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.audit_log TO authenticated, service_role;
DROP POLICY IF EXISTS audit_log_select ON public.audit_log;
CREATE POLICY audit_log_select ON public.audit_log FOR SELECT TO authenticated
  USING (public.is_account_member(account_id, 'owner'));

-- Quién actúa. Con sesión, su usuario. Con la clave de servicio, el que el
-- servidor declara en `x-wacrm-actor` después de haber autorizado la petición;
-- esa cabecera no se mira en ningún otro caso.
CREATE OR REPLACE FUNCTION public.audit_actor() RETURNS uuid
LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE
  v_declared text;
BEGIN
  IF auth.uid() IS NOT NULL THEN RETURN auth.uid(); END IF;
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RETURN NULL; END IF;
  v_declared := nullif(current_setting('request.headers', true), '')::json ->> 'x-wacrm-actor';
  IF v_declared ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' THEN RETURN v_declared::uuid; END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.audit_actor() FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.write_audit(
  p_account uuid, p_action text, p_target text, p_details jsonb, p_actor uuid DEFAULT NULL
) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  INSERT INTO public.audit_log (account_id, actor_user_id, actor_name, action, target_id, details)
  SELECT a.id, w.id, (SELECT coalesce(nullif(p.full_name, ''), p.email) FROM public.profiles p WHERE p.user_id = w.id),
    p_action, p_target, coalesce(p_details, '{}'::jsonb)
  -- Al borrar una empresa sus filas caen en cascada: ya no hay dónde anotar.
  FROM public.accounts a, (SELECT coalesce(p_actor, public.audit_actor()) AS id) w
  WHERE a.id = p_account;
$$;
REVOKE ALL ON FUNCTION public.write_audit(uuid, text, text, jsonb, uuid) FROM PUBLIC, anon, authenticated, service_role;

-- Para lo que no cambia ninguna fila, como una exportación.
CREATE OR REPLACE FUNCTION public.record_audit_event(
  p_account uuid, p_actor uuid, p_action text, p_details jsonb DEFAULT '{}'::jsonb
) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.write_audit(p_account, p_action, NULL, p_details, p_actor);
$$;
REVOKE ALL ON FUNCTION public.record_audit_event(uuid, uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_audit_event(uuid, uuid, text, jsonb) TO service_role;

-- audit_row(sujeto, columnas visibles, columnas secretas). De las secretas se
-- anota que cambiaron. Una actualización que no toca ninguna no deja fila.
CREATE OR REPLACE FUNCTION public.audit_row() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_old jsonb := CASE WHEN TG_OP <> 'INSERT' THEN to_jsonb(OLD) ELSE '{}'::jsonb END;
  v_new jsonb := CASE WHEN TG_OP <> 'DELETE' THEN to_jsonb(NEW) ELSE '{}'::jsonb END;
  v_row jsonb := CASE WHEN TG_OP = 'DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
  v_visible text[] := string_to_array(TG_ARGV[1], ',');
  v_secret text[] := string_to_array(TG_ARGV[2], ',');
  v_details jsonb := '{}'::jsonb;
  v_secrets text[];
BEGIN
  SELECT coalesce(jsonb_object_agg(c, CASE TG_OP
      WHEN 'UPDATE' THEN jsonb_build_object('from', v_old -> c, 'to', v_new -> c)
      ELSE v_row -> c END), '{}'::jsonb)
  INTO v_details
  FROM unnest(v_visible) c
  WHERE TG_OP <> 'UPDATE' OR v_old -> c IS DISTINCT FROM v_new -> c;

  SELECT array_agg(c ORDER BY c) INTO v_secrets
  FROM unnest(v_secret) c
  WHERE v_old ->> c IS DISTINCT FROM v_new ->> c;
  IF TG_OP = 'UPDATE' AND v_details = '{}'::jsonb AND v_secrets IS NULL THEN RETURN NULL; END IF;
  IF TG_OP <> 'DELETE' AND v_secrets IS NOT NULL THEN
    v_details := v_details || jsonb_build_object('secrets_changed', to_jsonb(v_secrets));
    -- El primer envío tras actualizar la aplicación vuelve a cifrar los valores
    -- antiguos: puede ser eso y no una credencial nueva.
    IF EXISTS (SELECT 1 FROM unnest(v_secrets) c WHERE v_old ->> c ~ '^[0-9a-f]+:[0-9a-f]+$') THEN
      v_details := v_details || '{"previous_cipher": "legacy"}'::jsonb;
    END IF;
  END IF;

  PERFORM public.write_audit((v_row ->> 'account_id')::uuid,
    TG_ARGV[0] || '.' || CASE TG_OP WHEN 'INSERT' THEN 'created' WHEN 'UPDATE' THEN 'updated' ELSE 'deleted' END,
    v_row ->> 'id', v_details);
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.audit_row() FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.audit_membership() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM public.write_audit(OLD.account_id, 'member.deleted', OLD.user_id::text,
      jsonb_build_object('role', OLD.account_role));
  ELSIF NEW.account_id IS DISTINCT FROM OLD.account_id THEN
    PERFORM public.write_audit(OLD.account_id, 'member.removed', OLD.user_id::text,
      jsonb_build_object('role', OLD.account_role));
    -- La empresa personal que recibe a quien sale no es un alta.
    IF NEW.account_role <> 'owner' THEN
      PERFORM public.write_audit(NEW.account_id, 'member.joined', NEW.user_id::text,
        jsonb_build_object('role', NEW.account_role));
    END IF;
  ELSIF NEW.account_role IS DISTINCT FROM OLD.account_role THEN
    PERFORM public.write_audit(NEW.account_id, 'member.role_changed', NEW.user_id::text,
      jsonb_build_object('from', OLD.account_role, 'to', NEW.account_role));
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.audit_membership() FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.audit_ownership() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.write_audit(NEW.id, 'account.ownership_transferred', NEW.owner_user_id::text,
    jsonb_build_object('from', OLD.owner_user_id, 'to', NEW.owner_user_id));
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.audit_ownership() FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE TRIGGER audit_membership AFTER UPDATE OF account_id, account_role OR DELETE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.audit_membership();
CREATE OR REPLACE TRIGGER audit_ownership AFTER UPDATE OF owner_user_id ON public.accounts
  FOR EACH ROW WHEN (OLD.owner_user_id IS DISTINCT FROM NEW.owner_user_id) EXECUTE FUNCTION public.audit_ownership();
CREATE OR REPLACE TRIGGER audit_change AFTER INSERT OR DELETE OR UPDATE OF allowed ON public.workspace_role_permissions
  FOR EACH ROW EXECUTE FUNCTION public.audit_row('permission', 'role,permission,allowed', '');
CREATE OR REPLACE TRIGGER audit_change AFTER INSERT OR DELETE ON public.account_invitations
  FOR EACH ROW EXECUTE FUNCTION public.audit_row('invitation', 'role,expires_at', '');
CREATE OR REPLACE TRIGGER audit_change AFTER INSERT OR DELETE OR UPDATE OF revoked_at, scopes, key_hash ON public.api_keys
  FOR EACH ROW EXECUTE FUNCTION public.audit_row('api_key', 'name,key_prefix,scopes,revoked_at', 'key_hash');
CREATE OR REPLACE TRIGGER audit_change AFTER INSERT OR DELETE
  OR UPDATE OF phone_number_id, waba_id, access_token, meta_app_id, meta_app_secret_encrypted ON public.whatsapp_config
  FOR EACH ROW EXECUTE FUNCTION public.audit_row('whatsapp', 'phone_number_id,waba_id,meta_app_id',
    'access_token,meta_app_secret_encrypted');
CREATE OR REPLACE TRIGGER audit_change AFTER INSERT OR DELETE
  OR UPDATE OF provider, model, is_active, auto_reply_enabled, api_key, embeddings_api_key ON public.ai_configs
  FOR EACH ROW EXECUTE FUNCTION public.audit_row('ai_config', 'provider,model,is_active,auto_reply_enabled',
    'api_key,embeddings_api_key');
CREATE OR REPLACE TRIGGER audit_change AFTER INSERT OR DELETE OR UPDATE OF access_token_encrypted, external_id ON public.ad_accounts
  FOR EACH ROW EXECUTE FUNCTION public.audit_row('ad_account', 'platform,external_id,name', 'access_token_encrypted');
CREATE OR REPLACE TRIGGER audit_change AFTER INSERT OR DELETE OR UPDATE OF url, secret, events ON public.webhook_endpoints
  FOR EACH ROW EXECUTE FUNCTION public.audit_row('webhook', 'events', 'url,secret');
CREATE OR REPLACE TRIGGER audit_change AFTER DELETE ON public.conversations
  FOR EACH ROW EXECUTE FUNCTION public.audit_row('conversation', 'contact_id', '');

-- ------------------------------------------------------------
-- 3. Plazos (PRIV-007, DB-004, D-4)
--
-- 90 días para registros y contextos técnicos. Los mensajes no se tocan. Un
-- lote por llamada: devuelve cuántas filas trató y el cron repite hasta que
-- sean menos que el lote.
-- ------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.purge_technical_records(p_kind text, p_limit integer DEFAULT 1000)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_before timestamptz := now() - interval '90 days';
  v_count integer;
BEGIN
  CASE p_kind
  WHEN 'automation_pending_executions' THEN
    DELETE FROM public.automation_pending_executions WHERE id IN (
      SELECT id FROM public.automation_pending_executions
      WHERE status IN ('done', 'failed') AND run_at < v_before LIMIT p_limit);
  WHEN 'automation_logs' THEN
    DELETE FROM public.automation_logs WHERE id IN (
      SELECT l.id FROM public.automation_logs l
      WHERE l.created_at < v_before
        -- Una espera larga sigue necesitando su historial.
        AND NOT EXISTS (SELECT 1 FROM public.automation_pending_executions e
          WHERE e.log_id = l.id AND e.status IN ('pending', 'running')) LIMIT p_limit);
  WHEN 'flow_run_events' THEN
    DELETE FROM public.flow_run_events WHERE id IN (
      SELECT e.id FROM public.flow_run_events e JOIN public.flow_runs r ON r.id = e.flow_run_id
      WHERE e.created_at < v_before AND r.status <> 'active' LIMIT p_limit);
  WHEN 'flow_run_vars' THEN
    -- La ejecución se conserva para las cifras; lo que escribió el cliente, no.
    UPDATE public.flow_runs SET vars = '{}'::jsonb WHERE id IN (
      SELECT id FROM public.flow_runs
      WHERE status <> 'active' AND vars <> '{}'::jsonb AND last_advanced_at < v_before LIMIT p_limit);
  WHEN 'notifications' THEN
    DELETE FROM public.notifications WHERE id IN (
      SELECT id FROM public.notifications WHERE created_at < v_before LIMIT p_limit);
  WHEN 'ai_reply_dispatches' THEN
    DELETE FROM public.ai_reply_dispatches WHERE id IN (
      SELECT id FROM public.ai_reply_dispatches WHERE created_at < v_before LIMIT p_limit);
  WHEN 'ai_conversation_state_events' THEN
    DELETE FROM public.ai_conversation_state_events WHERE id IN (
      SELECT id FROM public.ai_conversation_state_events WHERE created_at < v_before LIMIT p_limit);
  WHEN 'call_sdp' THEN
    -- Descripción técnica de la llamada, con direcciones de red.
    UPDATE public.call_sessions SET offer_sdp = '', answer_sdp = NULL, outgoing_sdp_answer = NULL WHERE id IN (
      SELECT id FROM public.call_sessions
      WHERE status IN ('ended', 'rejected', 'failed') AND created_at < v_before
        AND (offer_sdp <> '' OR answer_sdp IS NOT NULL OR outgoing_sdp_answer IS NOT NULL) LIMIT p_limit);
  WHEN 'pending_message_statuses' THEN
    -- Mismo plazo que la 075, también para empresas que ya no reciben estados.
    DELETE FROM public.pending_message_statuses WHERE (account_id, wamid) IN (
      SELECT account_id, wamid FROM public.pending_message_statuses
      WHERE received_at < now() - interval '1 day' LIMIT p_limit);
  WHEN 'background_jobs' THEN
    -- Cola de la 078, que puede no estar. Lo pendiente o en curso no se toca.
    IF to_regclass('public.background_jobs') IS NULL THEN RETURN 0; END IF;
    DELETE FROM public.background_jobs WHERE id IN (
      SELECT id FROM public.background_jobs
      WHERE (status = 'done' AND finished_at < now() - interval '7 days')
         OR (status = 'failed' AND finished_at < now() - interval '30 days') LIMIT p_limit);
  WHEN 'ai_usage_log' THEN
    -- Consumo, sin contenido de clientes: 13 meses, para comparar con el año anterior.
    DELETE FROM public.ai_usage_log WHERE id IN (
      SELECT id FROM public.ai_usage_log WHERE created_at < now() - interval '13 months' LIMIT p_limit);
  WHEN 'audit_log' THEN
    DELETE FROM public.audit_log WHERE id IN (
      SELECT id FROM public.audit_log WHERE created_at < now() - interval '2 years' LIMIT p_limit);
  ELSE
    RAISE EXCEPTION 'Unknown record kind: %', p_kind USING ERRCODE = '22023';
  END CASE;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;
REVOKE ALL ON FUNCTION public.purge_technical_records(text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.purge_technical_records(text, integer) TO service_role;

-- ------------------------------------------------------------
-- 4. Estado de la instalación (OPS-005, OPS-007, OPS-008, AUTHZ-012)
-- ------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.operations_snapshot() RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'now', now(),
    'schema', (SELECT coalesce(jsonb_agg(version ORDER BY version), '[]'::jsonb) FROM public.schema_release),
    'crons', (SELECT coalesce(jsonb_agg(to_jsonb(h) ORDER BY h.name), '[]'::jsonb) FROM public.cron_heartbeats h),
    -- Misma pregunta que la fila «cierre de credenciales» de check-applied.sql.
    'compat_bridge_open',
      has_column_privilege('authenticated', 'public.ai_configs', 'api_key', 'SELECT')
      OR has_column_privilege('authenticated', 'public.ad_accounts', 'access_token_encrypted', 'SELECT')
      OR has_column_privilege('authenticated', 'public.call_sessions', 'offer_sdp', 'SELECT')
      OR EXISTS (SELECT 1 FROM pg_catalog.pg_policies WHERE schemaname = 'public'
        AND tablename = 'whatsapp_config' AND policyname = 'whatsapp_config_select_compat'),
    'waits_due', (SELECT jsonb_build_object('count', count(*), 'oldest', min(run_at))
      FROM public.automation_pending_executions WHERE status = 'pending' AND run_at <= now()),
    'summaries_due', (SELECT jsonb_build_object('count', count(*), 'oldest', min(available_at))
      FROM public.ai_summary_jobs WHERE available_at <= now())
  );
$$;
REVOKE ALL ON FUNCTION public.operations_snapshot() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.operations_snapshot() TO service_role;

-- ------------------------------------------------------------
-- 5. Anuncios abandonados (COV-007): en empresas con varias cuentas, los
-- intentos se gastaron preguntando solo a una. Vuelven a empezar.
-- ------------------------------------------------------------

UPDATE public.ad_entities e SET attempts = 0, last_attempt_at = NULL
WHERE e.campaign_id IS NULL AND e.attempts > 0
  AND (SELECT count(*) FROM public.ad_accounts a WHERE a.account_id = e.account_id AND a.platform = 'meta') > 1;

INSERT INTO public.schema_release (version, bundle)
VALUES ('081', 'supabase/migrations/081_operations.sql')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';
