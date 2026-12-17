-- ============================================================
-- 078_background_jobs
--
-- Cola duradera de trabajos de fondo. El trabajo queda escrito antes de
-- hacerse, así que un reinicio o un fallo lo retrasan pero no lo pierden:
--
--   1. `background_jobs`: un trabajo por fila. Quien lo toma tiene una
--      reserva con caducidad; si muere, otro lo retoma.
--   2. Con `order_key`, los trabajos de un mismo hilo van de uno en uno y en
--      orden. El que agota sus intentos queda `failed` y deja paso.
--   3. `account_job_settings`: interruptor por empresa. Sin fila, apagado.
--   4. Un mensaje entrante y el trabajo de atenderlo se guardan a la vez.
--   5. Un webhook saliente se desactiva tras un día sin responder, no tras
--      una ráfaga, y antes se avisa a los administradores.
--
-- Se aplica ANTES de desplegar. Solo añade: la aplicación anterior no usa
-- nada de esto. Idempotente. Ejecutar en una transacción.
-- ============================================================

SET LOCAL lock_timeout = '3s';

-- ------------------------------------------------------------
-- 1. Tablas
-- ------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.background_jobs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (char_length(kind) BETWEEN 1 AND 64),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  order_key text,
  dedupe_key text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'running', 'done', 'failed')),
  attempts integer NOT NULL DEFAULT 0,
  run_at timestamptz NOT NULL DEFAULT now(),
  lease_token uuid,
  lease_until timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  finished_at timestamptz
);

COMMENT ON TABLE public.background_jobs IS
  'Trabajos de fondo (078). Al terminar bien se borra el contenido y queda la fila, que impide repetirlo.';
COMMENT ON COLUMN public.background_jobs.order_key IS
  'Los trabajos de una empresa y tipo con la misma clave van de uno en uno y en orden de llegada.';
COMMENT ON COLUMN public.background_jobs.dedupe_key IS
  'Un solo trabajo por empresa, tipo y clave mientras exista la fila.';

CREATE UNIQUE INDEX IF NOT EXISTS background_jobs_dedupe
  ON public.background_jobs (account_id, kind, dedupe_key) WHERE dedupe_key IS NOT NULL;
-- La garantía de orden no depende solo de la función que reserva.
CREATE UNIQUE INDEX IF NOT EXISTS background_jobs_one_running
  ON public.background_jobs (account_id, kind, order_key)
  WHERE status = 'running' AND order_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS background_jobs_open
  ON public.background_jobs (kind, account_id, id) WHERE status IN ('pending', 'running');
CREATE INDEX IF NOT EXISTS background_jobs_open_order
  ON public.background_jobs (account_id, kind, order_key, id)
  WHERE status IN ('pending', 'running') AND order_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS background_jobs_due
  ON public.background_jobs (run_at) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS background_jobs_finished
  ON public.background_jobs (status, finished_at) WHERE status IN ('done', 'failed');

CREATE TABLE IF NOT EXISTS public.account_job_settings (
  account_id uuid PRIMARY KEY REFERENCES public.accounts(id) ON DELETE CASCADE,
  queue_enabled boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.account_job_settings IS
  'Interruptor de la cola por empresa (078). Solo decide por dónde entra lo nuevo: lo pendiente se termina siempre.';

ALTER TABLE public.background_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.account_job_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.background_jobs FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.account_job_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.background_jobs TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.account_job_settings TO service_role;

-- ------------------------------------------------------------
-- 2. Añadir
-- ------------------------------------------------------------

-- `p_jobs`: lista de { account_id, kind, payload, order_key, dedupe_key,
-- run_at, lease_seconds }. Todos o ninguno, y en el orden de la lista. Con
-- `lease_seconds` el trabajo nace reservado para quien lo añade. No devuelve
-- los que ya existían.
CREATE OR REPLACE FUNCTION public.enqueue_background_jobs(p_jobs jsonb)
RETURNS TABLE (id bigint, account_id uuid, kind text, dedupe_key text, attempts integer, lease_token uuid, created_at timestamptz, started_at timestamptz)
LANGUAGE sql
SET search_path = ''
AS $$
  INSERT INTO public.background_jobs AS j
    (account_id, kind, payload, order_key, dedupe_key, run_at, status, attempts, lease_token, lease_until, started_at)
  SELECT (item->>'account_id')::uuid, item->>'kind', coalesce(item->'payload', '{}'::jsonb),
    item->>'order_key', item->>'dedupe_key', coalesce((item->>'run_at')::timestamptz, now()),
    CASE WHEN lease IS NULL THEN 'pending' ELSE 'running' END,
    CASE WHEN lease IS NULL THEN 0 ELSE 1 END,
    CASE WHEN lease IS NULL THEN NULL ELSE gen_random_uuid() END,
    now() + make_interval(secs => lease),
    CASE WHEN lease IS NULL THEN NULL ELSE now() END
  FROM jsonb_array_elements(p_jobs) WITH ORDINALITY AS list(item, position)
  CROSS JOIN LATERAL (SELECT (item->>'lease_seconds')::double precision AS lease) AS l
  ORDER BY position
  ON CONFLICT (account_id, kind, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING
  RETURNING j.id, j.account_id, j.kind, j.dedupe_key, j.attempts, j.lease_token, j.created_at, j.started_at;
$$;

-- ------------------------------------------------------------
-- 3. Reservar, prolongar y terminar
-- ------------------------------------------------------------

-- Toma un trabajo vencido. `p_lanes` limita cada tipo en total y por empresa:
-- { "tipo": { "total": 8, "account": 3 } }. Empieza por la empresa con menos
-- trabajos en curso, para que una ráfaga de una no detenga a las demás.
CREATE OR REPLACE FUNCTION public.claim_background_job(p_lanes jsonb, p_lease_seconds double precision DEFAULT 90)
RETURNS TABLE (id bigint, account_id uuid, kind text, payload jsonb, attempts integer, lease_token uuid, created_at timestamptz, started_at timestamptz)
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_id bigint;
BEGIN
  -- Las reservas van de una en una: así los límites y el orden se deciden
  -- viendo las anteriores ya confirmadas.
  PERFORM pg_catalog.pg_advisory_xact_lock(78, 0);
  LOOP
    WITH lanes AS (
      SELECT l.key AS kind, (l.value->>'total')::integer AS total, (l.value->>'account')::integer AS per_account
      FROM jsonb_each(p_lanes) AS l
    ), busy AS (
      SELECT j.kind, j.account_id, count(*) AS n
      FROM public.background_jobs j
      WHERE j.status = 'running' AND j.lease_until > now() AND j.kind IN (SELECT lanes.kind FROM lanes)
      GROUP BY j.kind, j.account_id
    ), waiting AS (
      SELECT DISTINCT j.kind, j.account_id
      FROM public.background_jobs j
      WHERE j.status IN ('pending', 'running') AND j.kind IN (SELECT lanes.kind FROM lanes)
    )
    SELECT head.id INTO v_id
    FROM waiting w
    JOIN lanes ON lanes.kind = w.kind
    LEFT JOIN busy ON busy.kind = w.kind AND busy.account_id = w.account_id
    CROSS JOIN LATERAL (
      SELECT j.id, j.run_at
      FROM public.background_jobs j
      WHERE j.kind = w.kind AND j.account_id = w.account_id
        AND (
          (j.status = 'running' AND j.lease_until <= now())
          OR (j.status = 'pending' AND j.run_at <= now() AND (
            j.order_key IS NULL OR NOT EXISTS (
              SELECT 1 FROM public.background_jobs o
              WHERE o.account_id = j.account_id AND o.kind = j.kind AND o.order_key = j.order_key
                AND o.status IN ('pending', 'running')
                AND (o.id < j.id OR o.status = 'running') AND o.id <> j.id
            )
          ))
        )
      ORDER BY j.id
      LIMIT 1
    ) AS head
    WHERE coalesce(busy.n, 0) < lanes.per_account
      AND coalesce((SELECT sum(b.n) FROM busy b WHERE b.kind = w.kind), 0) < lanes.total
    ORDER BY coalesce(busy.n, 0), head.run_at, head.id
    LIMIT 1;

    IF v_id IS NULL THEN RETURN; END IF;

    -- Quien tenía la reserva vencida puede haber terminado justo ahora.
    RETURN QUERY
      UPDATE public.background_jobs j
        SET status = 'running', attempts = j.attempts + 1, lease_token = gen_random_uuid(),
            lease_until = now() + make_interval(secs => p_lease_seconds),
            started_at = coalesce(j.started_at, now())
        WHERE j.id = (
          SELECT c.id FROM public.background_jobs c
          WHERE c.id = v_id AND (c.status = 'pending' OR (c.status = 'running' AND c.lease_until <= now()))
          FOR UPDATE SKIP LOCKED
        )
        RETURNING j.id, j.account_id, j.kind, j.payload, j.attempts, j.lease_token, j.created_at, j.started_at;
    IF FOUND THEN RETURN; END IF;
    PERFORM pg_catalog.pg_sleep(0.01);
  END LOOP;
END;
$$;

-- Devuelve false si la reserva ya es de otro.
CREATE OR REPLACE FUNCTION public.extend_background_job(p_id bigint, p_token uuid, p_lease_seconds double precision DEFAULT 90)
RETURNS boolean
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  UPDATE public.background_jobs
    SET lease_until = now() + make_interval(secs => p_lease_seconds)
    WHERE id = p_id AND lease_token = p_token AND status = 'running';
  RETURN FOUND;
END;
$$;

-- `p_outcome`: done, retry (vuelve a intentarse dentro de `p_retry_seconds`) o
-- failed. Devuelve false si la reserva ya es de otro.
CREATE OR REPLACE FUNCTION public.finish_background_job(
  p_id bigint, p_token uuid, p_outcome text,
  p_retry_seconds double precision DEFAULT 0, p_error text DEFAULT NULL
) RETURNS boolean
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF p_outcome IS NULL OR p_outcome NOT IN ('done', 'retry', 'failed') THEN
    RAISE EXCEPTION 'Unknown job outcome' USING ERRCODE = '22023';
  END IF;
  UPDATE public.background_jobs
    SET status = CASE p_outcome WHEN 'retry' THEN 'pending' ELSE p_outcome END,
        run_at = CASE p_outcome WHEN 'retry' THEN now() + make_interval(secs => p_retry_seconds) ELSE run_at END,
        payload = CASE p_outcome WHEN 'done' THEN '{}'::jsonb ELSE payload END,
        last_error = CASE p_outcome WHEN 'done' THEN NULL ELSE left(p_error, 500) END,
        finished_at = CASE p_outcome WHEN 'retry' THEN NULL ELSE now() END,
        lease_token = NULL, lease_until = NULL
    WHERE id = p_id AND lease_token = p_token AND status = 'running';
  RETURN FOUND;
END;
$$;

-- ------------------------------------------------------------
-- 4. Mensaje entrante con su trabajo
-- ------------------------------------------------------------

-- `record_inbound_message` (075) y, en la misma transacción, el trabajo de
-- atenderlo: no puede quedar un mensaje guardado que nadie vaya a atender.
CREATE OR REPLACE FUNCTION public.record_inbound_message_job(
  p_account uuid,
  p_conversation uuid,
  p_wamid text,
  p_at timestamptz,
  p_content_type text,
  p_content_text text,
  p_preview text,
  p_media_url text,
  p_reply_to uuid,
  p_interactive_reply_id text,
  p_kind text,
  p_turn jsonb
) RETURNS boolean
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_first boolean;
BEGIN
  v_first := public.record_inbound_message(p_account, p_conversation, p_wamid, p_at, p_content_type,
    p_content_text, p_preview, p_media_url, p_reply_to, p_interactive_reply_id);
  INSERT INTO public.background_jobs (account_id, kind, payload, order_key, dedupe_key)
    VALUES (p_account, p_kind, p_turn || jsonb_build_object('isFirstInboundMessage', v_first),
      p_conversation::text, p_wamid)
    ON CONFLICT (account_id, kind, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING;
  RETURN v_first;
END;
$$;

-- ------------------------------------------------------------
-- 5. Webhooks salientes
-- ------------------------------------------------------------

ALTER TABLE public.webhook_endpoints
  ADD COLUMN IF NOT EXISTS failing_since timestamptz,
  ADD COLUMN IF NOT EXISTS warned_at timestamptz;

COMMENT ON COLUMN public.webhook_endpoints.failing_since IS
  'Primer fallo de la racha actual. Solo vale si failure_count > 0 (078).';

ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE public.notifications ADD CONSTRAINT notifications_type_check
  CHECK (type IN ('conversation_assigned', 'deal_assigned', 'task_due', 'ai_handoff', 'missed_call', 'webhook_failing'));

-- Anota una entrega. Avisa a los administradores cuando la racha de fallos
-- dura `p_warn_after` y desactiva el destino cuando además suma
-- `p_max_failures` fallos y dura `p_disable_after`. Devuelve ok, failing,
-- warned o disabled; NULL si el destino ya no existe.
CREATE OR REPLACE FUNCTION public.record_webhook_result(
  p_account uuid,
  p_endpoint uuid,
  p_ok boolean,
  p_max_failures integer DEFAULT 15,
  p_warn_after interval DEFAULT '15 minutes',
  p_disable_after interval DEFAULT '24 hours'
) RETURNS text
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  e public.webhook_endpoints%ROWTYPE;
  v_since timestamptz;
  v_warned timestamptz;
  v_result text := 'failing';
  v_host text;
BEGIN
  SELECT * INTO e FROM public.webhook_endpoints
    WHERE id = p_endpoint AND account_id = p_account FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;

  IF p_ok THEN
    UPDATE public.webhook_endpoints
      SET failure_count = 0, failing_since = NULL, warned_at = NULL, last_delivery_at = now()
      WHERE id = e.id;
    RETURN 'ok';
  END IF;

  -- Reactivarlo pone el contador a cero: empieza otra racha.
  IF e.failure_count > 0 THEN
    v_since := coalesce(e.failing_since, now());
    v_warned := e.warned_at;
  ELSE
    v_since := now();
  END IF;

  IF e.is_active AND e.failure_count + 1 >= p_max_failures AND v_since <= now() - p_disable_after
     AND v_warned IS NOT NULL THEN
    v_result := 'disabled';
  ELSIF e.is_active AND v_warned IS NULL AND v_since <= now() - p_warn_after THEN
    v_result := 'warned';
    v_warned := now();
  END IF;

  UPDATE public.webhook_endpoints
    SET failure_count = e.failure_count + 1, failing_since = v_since, warned_at = v_warned,
        is_active = e.is_active AND v_result <> 'disabled'
    WHERE id = e.id;

  IF v_result IN ('warned', 'disabled') THEN
    v_host := coalesce(substring(e.url FROM '^https?://(?:[^/@]*@)?([^/:?#]+)'), 'tu servidor');
    INSERT INTO public.notifications (account_id, user_id, type, title, body)
    SELECT p_account, p.user_id, 'webhook_failing',
      CASE v_result WHEN 'disabled' THEN 'Webhook desactivado' ELSE 'Un webhook no responde' END,
      CASE v_result
        WHEN 'disabled' THEN v_host || ' lleva más de un día sin recibir eventos. Revisa la integración y vuelve a activarlo desde la API.'
        ELSE v_host || ' no está recibiendo los eventos. Los seguimos reintentando; si continúa un día así, se desactivará.'
      END
    FROM public.profiles p
    WHERE p.account_id = p_account AND p.account_role::text IN ('owner', 'admin');
  END IF;
  RETURN v_result;
END;
$$;

-- ------------------------------------------------------------
-- 6. Solo el servidor
-- ------------------------------------------------------------

REVOKE ALL ON FUNCTION public.enqueue_background_jobs(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_background_job(jsonb, double precision) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.extend_background_job(bigint, uuid, double precision) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.finish_background_job(bigint, uuid, text, double precision, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.record_inbound_message_job(uuid, uuid, text, timestamptz, text, text, text, text, uuid, text, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.record_webhook_result(uuid, uuid, boolean, integer, interval, interval) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_background_jobs(jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_background_job(jsonb, double precision) TO service_role;
GRANT EXECUTE ON FUNCTION public.extend_background_job(bigint, uuid, double precision) TO service_role;
GRANT EXECUTE ON FUNCTION public.finish_background_job(bigint, uuid, text, double precision, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.record_inbound_message_job(uuid, uuid, text, timestamptz, text, text, text, text, uuid, text, text, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.record_webhook_result(uuid, uuid, boolean, integer, interval, interval) TO service_role;

-- ------------------------------------------------------------

INSERT INTO public.schema_release (version, bundle)
VALUES ('078', 'supabase/migrations/078_background_jobs.sql')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';
