-- ============================================================
-- 088_ai_notes_on_request
--
-- El botón «Generar notas»: pone al día de una vez las notas de IA que faltan o
-- que se quedaron atrás.
--
--   1. `ai_summary_jobs` recuerda qué notas pidió una persona. Sigue habiendo
--      un solo trabajo por chat, lo pida quien lo pida.
--   2. `ai_summary_runs`: cómo va la última petición de cada empresa.
--   3. Contar lo pendiente, empezar, detener y dar por fallida una nota.
--   4. En cada empresa, lo pedido a mano va detrás de sus resúmenes automáticos.
--      Entre empresas la cola sigue por turnos, como hasta ahora. La instalación
--      anterior no toma lo pedido solo a mano.
--   5. Una petición larga no cuenta como cola atascada en los avisos.
--
-- Los resúmenes automáticos no cambian. Sin pulsar el botón, nada cambia.
--
-- Se aplica ANTES de desplegar; la aplicación anterior sigue igual. Necesita
-- la 076 y la 081. Idempotente. Ejecutar en una transacción.
-- ============================================================

SET LOCAL lock_timeout = '3s';

-- ------------------------------------------------------------
-- 1. Quién pidió cada nota
-- ------------------------------------------------------------

-- `manual_version = request_version` es «solo la pidió una persona»: cuando la
-- pide también la tarea automática, `request_version` sube y deja de serlo.
ALTER TABLE public.ai_summary_jobs
  ADD COLUMN IF NOT EXISTS manual_version bigint,
  ADD COLUMN IF NOT EXISTS manual_failures integer NOT NULL DEFAULT 0;

COMMENT ON COLUMN public.ai_summary_jobs.manual_version IS
  'Nulo: no la pidió nadie a mano. Igual a `request_version`: solo a mano. Otro valor: también la tarea automática.';

-- ------------------------------------------------------------
-- 2. La última petición de cada empresa
-- ------------------------------------------------------------

-- Lo que falta se cuenta en la cola. Solo recuentos: ningún dato de clientes.
CREATE TABLE IF NOT EXISTS public.ai_summary_runs (
  account_id uuid PRIMARY KEY REFERENCES public.accounts(id) ON DELETE CASCADE,
  started_at timestamptz NOT NULL DEFAULT now(),
  stopped_at timestamptz,
  done integer NOT NULL DEFAULT 0,
  failed integer NOT NULL DEFAULT 0,
  cancelled integer NOT NULL DEFAULT 0,
  failing_since timestamptz,
  failures_in_a_row integer NOT NULL DEFAULT 0,
  last_error text
);

COMMENT ON TABLE public.ai_summary_runs IS
  'Última vez que una empresa pidió generar sus notas. La lee y la escribe el servidor.';
COMMENT ON COLUMN public.ai_summary_runs.failing_since IS
  'Primer fallo desde la última nota hecha. Nulo si la última salió bien.';

ALTER TABLE public.ai_summary_runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ai_summary_runs FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.ai_summary_runs TO service_role;

-- Un trabajo se borra al terminar. Si era de una petición, cuenta: hecha si su
-- nota quedó al día, fallida si se descartó. Un chat borrado no es ninguna de
-- las dos. Vale también para la versión anterior de la aplicación.
CREATE OR REPLACE FUNCTION public.count_manual_ai_summary()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE public.ai_summary_runs r
  SET done = r.done + result.ok::integer,
      failed = r.failed + (NOT result.ok)::integer,
      failing_since = CASE WHEN result.ok THEN NULL ELSE r.failing_since END,
      failures_in_a_row = CASE WHEN result.ok THEN 0 ELSE r.failures_in_a_row END
  FROM (
    SELECT run.account_id,
      coalesce(note.source_version = v.version OR note.updated_at >= run.started_at, false) AS ok
    FROM public.conversations c
    JOIN public.ai_summary_runs run ON run.account_id = c.account_id
    LEFT JOIN public.ai_summary_content_versions v ON v.conversation_id = c.id
    LEFT JOIN public.ai_conversation_summaries note ON note.conversation_id = c.id
    WHERE c.id = OLD.conversation_id
  ) result
  WHERE r.account_id = result.account_id;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE TRIGGER count_manual_ai_summary
  AFTER DELETE ON public.ai_summary_jobs
  FOR EACH ROW WHEN (OLD.manual_version IS NOT NULL)
  EXECUTE FUNCTION public.count_manual_ai_summary();

-- Cuando la tarea automática pide una que ya estaba pedida a mano, para ella
-- empieza a esperar ahora: la hora del botón la haría pasar por atascada.
CREATE OR REPLACE FUNCTION public.join_manual_ai_summary()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.available_at := greatest(NEW.available_at, now());
  RETURN NEW;
END;
$$;

CREATE OR REPLACE TRIGGER join_manual_ai_summary
  BEFORE UPDATE ON public.ai_summary_jobs
  FOR EACH ROW WHEN (OLD.manual_version = OLD.request_version AND NEW.request_version > OLD.request_version)
  EXECUTE FUNCTION public.join_manual_ai_summary();

-- ------------------------------------------------------------
-- 3. Contar, empezar, detener y fallar
-- ------------------------------------------------------------

-- El mismo filtro que la pasada diaria, sin los chats que se quedaron sin
-- mensajes: de esos no hay nada que resumir.
CREATE OR REPLACE FUNCTION public.ai_summary_backlog(p_account uuid, p_since timestamptz)
RETURNS TABLE (conversation_id uuid, has_note boolean)
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT c.id, note.conversation_id IS NOT NULL
  FROM public.conversations c
  JOIN public.ai_summary_content_versions v ON v.conversation_id = c.id
  LEFT JOIN public.ai_conversation_summaries note ON note.conversation_id = c.id
  WHERE c.account_id = p_account
    AND (p_since IS NULL OR c.last_message_at >= p_since)
    AND note.source_version IS DISTINCT FROM v.version
    AND EXISTS (SELECT 1 FROM public.messages m WHERE m.conversation_id = c.id);
$$;

-- Cuántas notas faltan y cómo va la petición. `ahead` son las que la cola hará
-- antes que las de esta empresa: sus automáticas y, por turnos, las de otras.
CREATE OR REPLACE FUNCTION public.ai_summary_run_status(p_account uuid, p_since timestamptz)
RETURNS TABLE (
  missing integer, outdated integer, pending integer, ahead integer,
  started_at timestamptz, stopped_at timestamptz,
  done integer, failed integer, cancelled integer, last_error text
)
LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH backlog AS (
    SELECT count(*) FILTER (WHERE NOT b.has_note)::integer AS missing,
      count(*) FILTER (WHERE b.has_note)::integer AS outdated
    FROM public.ai_summary_backlog(p_account, p_since) b
  ), queue AS (
    SELECT c.account_id, count(*)::integer AS total, count(j.manual_version)::integer AS manual
    FROM public.ai_summary_jobs j
    JOIN public.conversations c ON c.id = j.conversation_id
    GROUP BY c.account_id
  ), own AS (
    SELECT coalesce(sum(q.manual), 0)::integer AS manual, coalesce(sum(q.total - q.manual), 0)::integer AS automatic
    FROM queue q WHERE q.account_id = p_account
  )
  SELECT b.missing, b.outdated, o.manual,
    (o.automatic + (
      SELECT coalesce(sum(least(q.total, CASE WHEN o.manual > 0 THEN o.manual ELSE b.missing + b.outdated END)), 0)
      FROM queue q WHERE q.account_id <> p_account
    ))::integer,
    r.started_at, r.stopped_at, r.done, r.failed, r.cancelled, r.last_error
  FROM backlog b CROSS JOIN own o
  LEFT JOIN public.ai_summary_runs r ON r.account_id = p_account;
$$;

-- Devuelve cuántas notas pidió; nulo si ya hay una petición en marcha. Dos a la
-- vez esperan turno y la segunda encuentra la primera.
CREATE OR REPLACE FUNCTION public.start_ai_summary_run(p_account uuid, p_since timestamptz)
RETURNS integer
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  requested integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('ai_summary_run:' || p_account, 0));
  IF EXISTS (
    SELECT 1 FROM public.ai_summary_jobs j
    JOIN public.conversations c ON c.id = j.conversation_id
    WHERE c.account_id = p_account AND j.manual_version IS NOT NULL
  ) THEN
    RETURN NULL;
  END IF;

  INSERT INTO public.ai_summary_jobs AS jobs (conversation_id, manual_version)
  SELECT b.conversation_id, 1 FROM public.ai_summary_backlog(p_account, p_since) b
  ORDER BY b.conversation_id
  -- Ya estaba en la cola. La versión sube por si se está descartando ahora.
  ON CONFLICT (conversation_id) DO UPDATE
  SET request_version = jobs.request_version + 1,
      available_at = least(jobs.available_at, now()),
      -- Los intentos de antes alargarían hasta una hora el siguiente.
      attempts = 0,
      manual_version = 0,
      manual_failures = 0;
  GET DIAGNOSTICS requested = ROW_COUNT;

  IF requested > 0 THEN
    INSERT INTO public.ai_summary_runs (account_id) VALUES (p_account)
    ON CONFLICT (account_id) DO UPDATE
    SET started_at = now(), stopped_at = NULL, done = 0, failed = 0, cancelled = 0,
        failing_since = NULL, failures_in_a_row = 0, last_error = NULL;
  END IF;
  RETURN requested;
END;
$$;

-- Deja de pedir las que no han empezado y dice cuántas eran. Las que también
-- pidió la tarea automática siguen en la cola, ya solo como suyas.
CREATE OR REPLACE FUNCTION public.release_manual_ai_summaries(p_account uuid)
RETURNS integer
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  released uuid[];
  only_manual uuid[];
BEGIN
  released := ARRAY(
    SELECT j.conversation_id
    FROM public.ai_summary_jobs j
    JOIN public.conversations c ON c.id = j.conversation_id
    WHERE c.account_id = p_account AND j.manual_version IS NOT NULL
      AND (j.lease_until IS NULL OR j.lease_until <= now())
    ORDER BY j.conversation_id
    FOR UPDATE OF j
  );
  only_manual := ARRAY(
    SELECT j.conversation_id FROM public.ai_summary_jobs j
    WHERE j.conversation_id = ANY (released) AND j.manual_version = j.request_version
  );
  UPDATE public.ai_summary_jobs SET manual_version = NULL, manual_failures = 0
  WHERE conversation_id = ANY (released);
  DELETE FROM public.ai_summary_jobs WHERE conversation_id = ANY (only_manual);
  RETURN cardinality(released);
END;
$$;

CREATE OR REPLACE FUNCTION public.stop_ai_summary_run(p_account uuid)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  released integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('ai_summary_run:' || p_account, 0));
  released := public.release_manual_ai_summaries(p_account);
  UPDATE public.ai_summary_runs
  SET cancelled = cancelled + released, stopped_at = coalesce(stopped_at, now())
  WHERE account_id = p_account AND (released > 0 OR EXISTS (
    SELECT 1 FROM public.ai_summary_jobs j
    JOIN public.conversations c ON c.id = j.conversation_id
    WHERE c.account_id = p_account AND j.manual_version IS NOT NULL
  ));
END;
$$;

-- Deja de esperar una nota que no salió. Si también la pidió la tarea automática
-- sigue en la cola como suya y devuelve falso.
CREATE OR REPLACE FUNCTION public.give_up_manual_ai_summary(p_conversation uuid)
RETURNS boolean
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  -- Primero la marca: así el borrado no vuelve a contarla.
  UPDATE public.ai_summary_jobs j SET manual_version = NULL, manual_failures = 0
  WHERE j.conversation_id = p_conversation AND j.manual_version <> j.request_version;
  IF FOUND THEN RETURN false; END IF;
  UPDATE public.ai_summary_jobs SET manual_version = NULL WHERE conversation_id = p_conversation;
  DELETE FROM public.ai_summary_jobs WHERE conversation_id = p_conversation;
  RETURN true;
END;
$$;

-- Un intento fallido. Con una nota automática no hace nada: esa se reintenta
-- como siempre. La pedida a mano se da por fallida al tercer intento, o antes
-- si repetir no sirve (`p_give_up`). Si falla todo (`p_close`, o diez minutos y
-- tres fallos seguidos sin que salga ninguna), se cierra la petición entera.
-- Devuelve si la nota salió de la cola: entonces no hay que reintentarla.
CREATE OR REPLACE FUNCTION public.fail_manual_ai_summary(
  target_conversation_id uuid, token uuid, p_code text, p_give_up boolean, p_close boolean
)
RETURNS boolean
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  run public.ai_summary_runs%ROWTYPE;
  owner_account uuid;
  tries integer;
  lost integer := 0;
  closing boolean;
  gone boolean := false;
BEGIN
  UPDATE public.ai_summary_jobs j SET manual_failures = j.manual_failures + 1
  FROM public.conversations c
  WHERE j.conversation_id = target_conversation_id AND c.id = j.conversation_id
    AND j.lease_token = token AND j.lease_until > now() AND j.manual_version IS NOT NULL
  RETURNING c.account_id, j.manual_failures INTO owner_account, tries;
  IF NOT FOUND THEN
    RETURN false;
  END IF;

  SELECT r.* INTO run FROM public.ai_summary_runs r WHERE r.account_id = owner_account;
  closing := p_close OR coalesce(
    run.failing_since < now() - interval '10 minutes' AND run.failures_in_a_row >= 2, false);
  IF closing THEN
    lost := public.release_manual_ai_summaries(owner_account);
  END IF;
  IF closing OR p_give_up OR tries >= 3 OR run.stopped_at IS NOT NULL THEN
    lost := lost + 1;
    gone := public.give_up_manual_ai_summary(target_conversation_id);
  END IF;

  UPDATE public.ai_summary_runs r
  SET failed = r.failed + lost, last_error = p_code,
      failing_since = coalesce(r.failing_since, now()), failures_in_a_row = r.failures_in_a_row + 1
  WHERE r.account_id = owner_account;
  RETURN gone;
END;
$$;

-- Si el proceso se apagó a mitad de una nota, nadie anotó el fallo. Cuenta como
-- un intento, y si ya se había detenido la petición no se vuelve a empezar.
CREATE OR REPLACE FUNCTION public.expire_manual_ai_summaries()
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  interrupted record;
BEGIN
  FOR interrupted IN
    SELECT j.conversation_id, c.account_id, j.manual_failures + 1 AS tries, r.stopped_at
    FROM public.ai_summary_jobs j
    JOIN public.conversations c ON c.id = j.conversation_id
    LEFT JOIN public.ai_summary_runs r ON r.account_id = c.account_id
    WHERE j.manual_version IS NOT NULL AND j.lease_until <= now()
    ORDER BY j.conversation_id
    FOR UPDATE OF j SKIP LOCKED
  LOOP
    IF interrupted.stopped_at IS NULL AND interrupted.tries < 3 THEN
      UPDATE public.ai_summary_jobs
      SET manual_failures = interrupted.tries, lease_token = NULL, lease_until = NULL
      WHERE conversation_id = interrupted.conversation_id;
      CONTINUE;
    END IF;
    PERFORM public.give_up_manual_ai_summary(interrupted.conversation_id);
    UPDATE public.ai_summary_runs r
    SET cancelled = r.cancelled + (r.stopped_at IS NOT NULL)::integer,
        failed = r.failed + (r.stopped_at IS NULL)::integer,
        last_error = CASE WHEN r.stopped_at IS NULL THEN 'summary_interrupted' ELSE r.last_error END
    WHERE r.account_id = interrupted.account_id;
  END LOOP;
END;
$$;

-- ------------------------------------------------------------
-- 4. Turnos de la cola
-- ------------------------------------------------------------

-- La usa la versión anterior de la aplicación, que descarta las notas si los
-- resúmenes automáticos están apagados: no toma las que solo se pidieron a mano.
CREATE OR REPLACE FUNCTION public.claim_ai_summary_job()
RETURNS TABLE (
  conversation_id uuid,
  request_version bigint,
  lease_token uuid,
  attempts integer
)
LANGUAGE sql
SET search_path = ''
AS $$
  WITH due AS (
    SELECT j.conversation_id
    FROM public.ai_summary_jobs j
    WHERE j.available_at <= now() AND (j.lease_until IS NULL OR j.lease_until <= now())
      AND j.manual_version IS DISTINCT FROM j.request_version
    ORDER BY j.available_at, j.conversation_id
    LIMIT 1
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.ai_summary_jobs j
  SET lease_token = gen_random_uuid(),
      lease_until = now() + interval '5 minutes',
      attempts = j.attempts + 1
  FROM due
  WHERE j.conversation_id = due.conversation_id
  RETURNING j.conversation_id, j.request_version, j.lease_token, j.attempts;
$$;

-- Igual que en la 076, con lo pedido solo a mano detrás de lo automático: una
-- petición de cientos de chats no retrasa el resumen de uno que se cierra en la
-- misma empresa.
CREATE OR REPLACE FUNCTION public.claim_next_ai_summary_job(p_served uuid[])
RETURNS TABLE (
  conversation_id uuid, account_id uuid, request_version bigint, lease_token uuid, attempts integer
)
LANGUAGE plpgsql SET search_path = '' AS $$
#variable_conflict use_column
BEGIN
  PERFORM public.expire_manual_ai_summaries();
  RETURN QUERY
  WITH due AS (
    SELECT j.conversation_id, c.account_id
    FROM public.ai_summary_jobs j
    JOIN public.conversations c ON c.id = j.conversation_id
    WHERE j.available_at <= now() AND (j.lease_until IS NULL OR j.lease_until <= now())
    ORDER BY coalesce(cardinality(array_positions(p_served, c.account_id)), 0),
      j.manual_version IS NOT DISTINCT FROM j.request_version, j.available_at, j.conversation_id
    LIMIT 1
    FOR UPDATE OF j SKIP LOCKED
  )
  UPDATE public.ai_summary_jobs j
  SET lease_token = gen_random_uuid(),
      lease_until = now() + interval '5 minutes',
      attempts = j.attempts + 1
  FROM due
  WHERE j.conversation_id = due.conversation_id
  RETURNING j.conversation_id, due.account_id, j.request_version, j.lease_token, j.attempts;
END;
$$;

-- ------------------------------------------------------------
-- 5. Avisos: igual que en la 081, sin lo pedido solo a mano en `summaries_due`.
-- Si la tarea se detiene, lo dice su latido.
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
      FROM public.ai_summary_jobs
      WHERE available_at <= now() AND manual_version IS DISTINCT FROM request_version)
  );
$$;

-- ------------------------------------------------------------
-- Permisos: solo el servidor
-- ------------------------------------------------------------

REVOKE ALL ON FUNCTION public.count_manual_ai_summary() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ai_summary_backlog(uuid, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ai_summary_run_status(uuid, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.start_ai_summary_run(uuid, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.release_manual_ai_summaries(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.stop_ai_summary_run(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fail_manual_ai_summary(uuid, uuid, text, boolean, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.give_up_manual_ai_summary(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.expire_manual_ai_summaries() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.join_manual_ai_summary() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ai_summary_backlog(uuid, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.ai_summary_run_status(uuid, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.start_ai_summary_run(uuid, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.release_manual_ai_summaries(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.stop_ai_summary_run(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.fail_manual_ai_summary(uuid, uuid, text, boolean, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.give_up_manual_ai_summary(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.expire_manual_ai_summaries() TO service_role;

-- ------------------------------------------------------------

INSERT INTO public.schema_release (version, bundle)
VALUES ('088', 'supabase/migrations/088_ai_notes_on_request.sql')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';
