-- ============================================================
-- 080_engine_integrity
--
-- Automatizaciones y flujos:
--
--   1. `accounts.timezone`: zona horaria de la empresa, America/Lima por
--      defecto. La usan las condiciones por hora.
--   2. Esperas: una por contacto y paso, con reserva que caduca y el paso en
--      curso anotado, para retomarlas sin repetir lo que ya salió.
--   3. El historial de una automatización empieza en `running`.
--   4. `automations.updated_by`: quién guardó los pasos por última vez.
--   5. Flujos: un solo mensaje del cliente mueve la ejecución a la vez, y el
--      guardado sustituye los nodos en una transacción.
--   6. Al borrar un contacto se cancelan sus esperas y se vacía lo que
--      escribió en los flujos.
--
-- Se aplica ANTES de desplegar. La aplicación anterior sigue funcionando:
-- solo hay columnas con valor por defecto, estados nuevos que no escribe y
-- funciones que no usa. Idempotente. Ejecutar en una transacción.
-- ============================================================

SET LOCAL lock_timeout = '3s';

-- ------------------------------------------------------------
-- 1. Zona horaria de la empresa
-- ------------------------------------------------------------

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'accounts' AND column_name = 'timezone'
  ) THEN
    ALTER TABLE public.accounts ADD COLUMN timezone text NOT NULL DEFAULT 'America/Lima';
    -- Quien ya eligió una zona para sus resúmenes o sus llamadas la conserva.
    -- 'UTC' es el valor de fábrica de ambos ajustes, no una elección.
    UPDATE public.accounts a SET timezone = chosen.zone
    FROM (
      SELECT DISTINCT ON (account_id) account_id, zone
      FROM (
        SELECT account_id, summary_time_zone AS zone, 1 AS priority FROM public.ai_configs
        UNION ALL
        SELECT account_id, timezone, 2 FROM public.call_workspace_settings
      ) configured
      WHERE zone <> 'UTC' AND EXISTS (SELECT FROM pg_catalog.pg_timezone_names WHERE name = configured.zone)
      ORDER BY account_id, priority
    ) chosen
    WHERE chosen.account_id = a.id AND chosen.zone <> a.timezone;
  END IF;
END $$;

COMMENT ON COLUMN public.accounts.timezone IS
  'Zona IANA de la empresa (080). Solo la cambia el servidor.';

CREATE OR REPLACE FUNCTION public.check_account_timezone()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_timezone_names WHERE name = NEW.timezone) THEN
    RAISE EXCEPTION 'Invalid account time zone: %', NEW.timezone USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.check_account_timezone() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS check_account_timezone ON public.accounts;
CREATE TRIGGER check_account_timezone
  BEFORE UPDATE OF timezone ON public.accounts
  FOR EACH ROW WHEN (OLD.timezone IS DISTINCT FROM NEW.timezone)
  EXECUTE FUNCTION public.check_account_timezone();

-- ------------------------------------------------------------
-- 2. Esperas de las automatizaciones
-- ------------------------------------------------------------

ALTER TABLE public.automation_pending_executions
  ADD COLUMN IF NOT EXISTS resume_after_step_id uuid,
  ADD COLUMN IF NOT EXISTS stop_at_step_id uuid,
  ADD COLUMN IF NOT EXISTS running_step_id uuid,
  ADD COLUMN IF NOT EXISTS claim_token uuid,
  ADD COLUMN IF NOT EXISTS claimed_at timestamptz,
  ADD COLUMN IF NOT EXISTS attempts integer NOT NULL DEFAULT 0;

COMMENT ON COLUMN public.automation_pending_executions.resume_after_step_id IS
  'Último paso terminado: se sigue por el siguiente. Sin clave ajena, porque guardar la automatización borra y vuelve a crear sus pasos. Nulo en las esperas anteriores a la 080.';
COMMENT ON COLUMN public.automation_pending_executions.stop_at_step_id IS
  'Condición de cuya rama no se sale, porque la aplicación anterior a la 080 ya siguió por debajo al aparcar la rama. Nulo: se sigue hasta el final.';
COMMENT ON COLUMN public.automation_pending_executions.running_step_id IS
  'Paso empezado y sin confirmar. Si la reserva caduca con él puesto, no se sabe si llegó al cliente.';

ALTER TABLE public.automation_pending_executions
  DROP CONSTRAINT IF EXISTS automation_pending_executions_status_check;
ALTER TABLE public.automation_pending_executions
  ADD CONSTRAINT automation_pending_executions_status_check
  CHECK (status IN ('pending', 'running', 'done', 'failed', 'cancelled'));

CREATE INDEX IF NOT EXISTS idx_automation_pending_contact
  ON public.automation_pending_executions (contact_id, automation_id) WHERE status IN ('pending', 'running');
CREATE INDEX IF NOT EXISTS idx_automation_pending_running
  ON public.automation_pending_executions (claimed_at) WHERE status = 'running';

-- Aparca una ejecución en un paso «esperar». Sustituye la espera anterior del
-- mismo contacto en el mismo paso, que queda `cancelled`.
DROP FUNCTION IF EXISTS public.schedule_automation_wait(uuid, uuid, uuid, uuid, jsonb, double precision);
CREATE OR REPLACE FUNCTION public.schedule_automation_wait(
  p_automation uuid, p_step uuid, p_contact uuid, p_log uuid,
  p_context jsonb, p_delay_seconds double precision, p_stop_at uuid DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_step public.automation_steps;
  v_automation public.automations;
  v_replaced uuid[];
  v_id uuid;
BEGIN
  SELECT * INTO STRICT v_automation FROM public.automations WHERE id = p_automation;
  SELECT * INTO STRICT v_step FROM public.automation_steps WHERE id = p_step AND automation_id = p_automation;

  IF p_contact IS NOT NULL THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(p_automation::text || p_step::text || p_contact::text, 80));
    WITH replaced AS (
      UPDATE public.automation_pending_executions
        SET status = 'cancelled', context = '{}'::jsonb
        WHERE automation_id = p_automation AND contact_id = p_contact
          AND resume_after_step_id = p_step AND status = 'pending'
        RETURNING log_id
    )
    SELECT array_agg(log_id) INTO v_replaced FROM replaced WHERE log_id IS NOT NULL;
    UPDATE public.automation_logs
      SET status = 'partial', error_message = 'replaced by a newer wait for the same contact'
      WHERE id = ANY (v_replaced) AND id IS DISTINCT FROM p_log;
  END IF;

  INSERT INTO public.automation_pending_executions (
    automation_id, account_id, user_id, contact_id, log_id,
    parent_step_id, branch, next_step_position, resume_after_step_id, stop_at_step_id, context, run_at, status
  ) VALUES (
    p_automation, v_automation.account_id, v_automation.user_id, p_contact, p_log,
    v_step.parent_step_id, v_step.branch, v_step.position + 1, p_step, p_stop_at, coalesce(p_context, '{}'::jsonb),
    now() + make_interval(secs => p_delay_seconds), 'pending'
  ) RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

-- Toma la siguiente espera vencida, o una cuya reserva caducó. Devuelve la
-- fila como estaba antes de tomarla: `status = 'running'` significa que
-- alguien la dejó a medias.
CREATE OR REPLACE FUNCTION public.claim_automation_wait(p_token uuid, p_stale_seconds double precision DEFAULT 900)
RETURNS SETOF public.automation_pending_executions
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_row public.automation_pending_executions;
BEGIN
  LOOP
    SELECT * INTO v_row FROM public.automation_pending_executions p
      WHERE (p.status = 'pending' AND p.run_at <= now())
         OR (p.status = 'running' AND coalesce(p.claimed_at, p.run_at) < now() - make_interval(secs => p_stale_seconds))
      ORDER BY p.run_at
      LIMIT 1
      FOR UPDATE SKIP LOCKED;
    IF NOT FOUND THEN RETURN; END IF;

    -- Dos fichas unidas pueden traer cada una su espera: vale la más nueva.
    IF v_row.status = 'pending' AND EXISTS (
      SELECT FROM public.automation_pending_executions newer
      WHERE newer.contact_id = v_row.contact_id AND newer.automation_id = v_row.automation_id
        AND newer.resume_after_step_id = v_row.resume_after_step_id
        AND newer.status = 'pending' AND (newer.created_at, newer.id) > (v_row.created_at, v_row.id)
    ) THEN
      UPDATE public.automation_pending_executions
        SET status = 'cancelled', context = '{}'::jsonb WHERE id = v_row.id;
      UPDATE public.automation_logs
        SET status = 'partial', error_message = 'replaced by a newer wait for the same contact'
        WHERE id = v_row.log_id;
      CONTINUE;
    END IF;

    UPDATE public.automation_pending_executions
      SET status = 'running', claim_token = p_token, claimed_at = now(), attempts = attempts + 1
      WHERE id = v_row.id;
    RETURN NEXT v_row;
    RETURN;
  END LOOP;
END;
$$;

-- ------------------------------------------------------------
-- 3 y 4. Historial y quién guardó
-- ------------------------------------------------------------

ALTER TABLE public.automation_logs DROP CONSTRAINT IF EXISTS automation_logs_status_check;
ALTER TABLE public.automation_logs ADD CONSTRAINT automation_logs_status_check
  CHECK (status IN ('running', 'success', 'partial', 'failed'));
CREATE INDEX IF NOT EXISTS idx_automation_logs_running
  ON public.automation_logs (created_at) WHERE status = 'running';

-- Un mensaje entrante puede atenderse dos veces si el proceso muere a medias:
-- cada automatización lo toma una sola vez.
ALTER TABLE public.automation_logs ADD COLUMN IF NOT EXISTS source_id text;
COMMENT ON COLUMN public.automation_logs.source_id IS
  'Qué la disparó, p. ej. el id del mensaje entrante. Nulo: sin control de repetición.';
CREATE UNIQUE INDEX IF NOT EXISTS automation_logs_one_per_source
  ON public.automation_logs (automation_id, source_id) WHERE source_id IS NOT NULL;

ALTER TABLE public.automations
  ADD COLUMN IF NOT EXISTS updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL;
COMMENT ON COLUMN public.automations.updated_by IS
  'Quién guardó los pasos por última vez; sus permisos son los que se comprueban. Nulo: quien la creó.';

-- ------------------------------------------------------------
-- 5. Flujos
-- ------------------------------------------------------------

ALTER TABLE public.flow_runs
  ADD COLUMN IF NOT EXISTS lease_token uuid,
  ADD COLUMN IF NOT EXISTS lease_until timestamptz;
COMMENT ON COLUMN public.flow_runs.lease_token IS
  'Quien atiende un mensaje del cliente reserva la ejecución; el siguiente espera a que termine.';

-- Reserva la ejecución si nadie la tiene. Devuelve la fila ya reservada.
CREATE OR REPLACE FUNCTION public.claim_flow_run(p_run uuid, p_token uuid, p_lease_seconds double precision DEFAULT 60)
RETURNS SETOF public.flow_runs
LANGUAGE sql
SET search_path = ''
AS $$
  UPDATE public.flow_runs
    SET lease_token = p_token, lease_until = now() + make_interval(secs => p_lease_seconds)
    WHERE id = p_run AND status = 'active' AND (lease_until IS NULL OR lease_until < now())
    RETURNING *;
$$;

-- Deja escrito a qué nodo se pasa, antes de que el nodo haga nada. Devuelve
-- false si la reserva ya es de otro o la ejecución terminó.
CREATE OR REPLACE FUNCTION public.enter_flow_node(
  p_run uuid, p_token uuid, p_node text, p_lease_seconds double precision DEFAULT 60
) RETURNS boolean
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  UPDATE public.flow_runs
    SET current_node_key = p_node, last_advanced_at = clock_timestamp(),
        lease_until = now() + make_interval(secs => p_lease_seconds)
    WHERE id = p_run AND lease_token = p_token AND status = 'active';
  RETURN FOUND;
END;
$$;

-- Cierra las ejecuciones sin respuesta pasado el plazo de su flujo (24 h si no
-- dice otro). Sin argumentos, todas; con contacto, solo las suyas.
CREATE OR REPLACE FUNCTION public.expire_flow_runs(p_account uuid DEFAULT NULL, p_contact uuid DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_count integer;
BEGIN
  WITH due AS (
    SELECT r.id, limits.hours, extract(epoch FROM now() - r.last_advanced_at) / 3600 AS age
    FROM public.flow_runs r
    JOIN public.flows f ON f.id = r.flow_id
    CROSS JOIN LATERAL (
      SELECT CASE WHEN jsonb_typeof(f.fallback_policy -> 'on_timeout_hours') = 'number'
                   AND (f.fallback_policy ->> 'on_timeout_hours')::double precision > 0
        THEN (f.fallback_policy ->> 'on_timeout_hours')::double precision ELSE 24 END AS hours
    ) limits
    WHERE r.status = 'active'
      AND (p_account IS NULL OR r.account_id = p_account)
      AND (p_contact IS NULL OR r.contact_id = p_contact)
      AND extract(epoch FROM now() - r.last_advanced_at) / 3600 >= limits.hours
      AND (r.lease_until IS NULL OR r.lease_until < now())
    FOR UPDATE OF r SKIP LOCKED
  ), closed AS (
    UPDATE public.flow_runs r
      SET status = 'timed_out', ended_at = now(), end_reason = 'stale_sweep', lease_token = NULL, lease_until = NULL
      FROM due WHERE r.id = due.id
      RETURNING r.id, due.hours, due.age
  )
  INSERT INTO public.flow_run_events (flow_run_id, event_type, payload)
    SELECT id, 'timeout', jsonb_build_object('age_hours', round(age::numeric, 1), 'policy_hours', hours) FROM closed;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

-- Guarda un flujo y, si vienen, sustituye sus nodos: todo o nada.
-- Devuelve saved, not_found, o changed si el flujo cambió de estado desde que
-- se validó.
CREATE OR REPLACE FUNCTION public.save_flow(
  p_flow uuid, p_account uuid, p_expected_status text, p_patch jsonb, p_nodes jsonb DEFAULT NULL
) RETURNS text
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_flow public.flows;
BEGIN
  SELECT * INTO v_flow FROM public.flows WHERE id = p_flow AND account_id = p_account FOR UPDATE;
  IF NOT FOUND THEN RETURN 'not_found'; END IF;
  IF v_flow.status <> p_expected_status THEN RETURN 'changed'; END IF;

  UPDATE public.flows SET
    name = CASE WHEN p_patch ? 'name' THEN p_patch ->> 'name' ELSE name END,
    description = CASE WHEN p_patch ? 'description' THEN p_patch ->> 'description' ELSE description END,
    trigger_type = CASE WHEN p_patch ? 'trigger_type' THEN p_patch ->> 'trigger_type' ELSE trigger_type END,
    trigger_config = CASE WHEN p_patch ? 'trigger_config' THEN p_patch -> 'trigger_config' ELSE trigger_config END,
    entry_node_id = CASE WHEN p_patch ? 'entry_node_id' THEN p_patch ->> 'entry_node_id' ELSE entry_node_id END,
    fallback_policy = CASE WHEN p_patch ? 'fallback_policy' THEN p_patch -> 'fallback_policy' ELSE fallback_policy END,
    updated_at = now()
  WHERE id = p_flow;

  IF p_nodes IS NOT NULL THEN
    DELETE FROM public.flow_nodes WHERE flow_id = p_flow;
    -- `created_at` conserva el orden en que el editor las envió.
    INSERT INTO public.flow_nodes (flow_id, node_key, node_type, config, position_x, position_y, created_at)
    SELECT p_flow, node.value ->> 'node_key', node.value ->> 'node_type', coalesce(node.value -> 'config', '{}'::jsonb),
           coalesce(round((node.value ->> 'position_x')::numeric)::integer, 0),
           coalesce(round((node.value ->> 'position_y')::numeric)::integer, 0),
           now() + make_interval(secs => node.ordinality / 1000000.0)
    FROM jsonb_array_elements(p_nodes) WITH ORDINALITY AS node(value, ordinality);
  END IF;
  RETURN 'saved';
END;
$$;

-- ------------------------------------------------------------
-- 6. Borrado de un contacto
-- ------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.clear_contact_engine_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE public.automation_pending_executions
    SET status = CASE WHEN status IN ('pending', 'running') THEN 'cancelled' ELSE status END,
        context = '{}'::jsonb
    WHERE contact_id = OLD.id;
  UPDATE public.flow_runs
    SET vars = '{}'::jsonb,
        ended_at = CASE WHEN status = 'active' THEN now() ELSE ended_at END,
        end_reason = CASE WHEN status = 'active' THEN 'contact_deleted' ELSE end_reason END,
        status = CASE WHEN status = 'active' THEN 'failed' ELSE status END
    WHERE contact_id = OLD.id;
  RETURN OLD;
END;
$$;
REVOKE ALL ON FUNCTION public.clear_contact_engine_state() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS clear_contact_engine_state ON public.contacts;
CREATE TRIGGER clear_contact_engine_state
  BEFORE DELETE ON public.contacts
  FOR EACH ROW EXECUTE FUNCTION public.clear_contact_engine_state();

-- ------------------------------------------------------------
-- Permisos: solo el servidor
-- ------------------------------------------------------------

REVOKE ALL ON FUNCTION public.schedule_automation_wait(uuid, uuid, uuid, uuid, jsonb, double precision, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_automation_wait(uuid, double precision) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_flow_run(uuid, uuid, double precision) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.enter_flow_node(uuid, uuid, text, double precision) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.expire_flow_runs(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.save_flow(uuid, uuid, text, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.schedule_automation_wait(uuid, uuid, uuid, uuid, jsonb, double precision, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_automation_wait(uuid, double precision) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_flow_run(uuid, uuid, double precision) TO service_role;
GRANT EXECUTE ON FUNCTION public.enter_flow_node(uuid, uuid, text, double precision) TO service_role;
GRANT EXECUTE ON FUNCTION public.expire_flow_runs(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.save_flow(uuid, uuid, text, jsonb, jsonb) TO service_role;

-- ------------------------------------------------------------

INSERT INTO public.schema_release (version, bundle)
VALUES ('080', 'supabase/migrations/080_engine_integrity.sql')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';
