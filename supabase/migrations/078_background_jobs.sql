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
RETURNS TABLE (id bigint, account_id uuid, kind text, dedupe_key text, attempts integer, lease_token uuid, created_at timestamptz)
LANGUAGE sql
SET search_path = ''
AS $$
  INSERT INTO public.background_jobs AS j
    (account_id, kind, payload, order_key, dedupe_key, run_at, status, attempts, lease_token, lease_until)
  SELECT (item->>'account_id')::uuid, item->>'kind', coalesce(item->'payload', '{}'::jsonb),
    item->>'order_key', item->>'dedupe_key', coalesce((item->>'run_at')::timestamptz, now()),
    CASE WHEN lease IS NULL THEN 'pending' ELSE 'running' END,
    CASE WHEN lease IS NULL THEN 0 ELSE 1 END,
    CASE WHEN lease IS NULL THEN NULL ELSE gen_random_uuid() END,
    now() + make_interval(secs => lease)
  FROM jsonb_array_elements(p_jobs) WITH ORDINALITY AS list(item, position)
  CROSS JOIN LATERAL (SELECT (item->>'lease_seconds')::double precision AS lease) AS l
  ORDER BY position
  ON CONFLICT (account_id, kind, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING
  RETURNING j.id, j.account_id, j.kind, j.dedupe_key, j.attempts, j.lease_token, j.created_at;
$$;

-- ------------------------------------------------------------
-- 3. Reservar, prolongar y terminar
-- ------------------------------------------------------------

-- Toma un trabajo vencido. `p_lanes` limita cada tipo en total y por empresa:
-- { "tipo": { "total": 8, "account": 3 } }. Empieza por la empresa con menos
-- trabajos en curso, para que una ráfaga de una no detenga a las demás.
CREATE OR REPLACE FUNCTION public.claim_background_job(p_lanes jsonb, p_lease_seconds double precision DEFAULT 90)
RETURNS TABLE (id bigint, account_id uuid, kind text, payload jsonb, attempts integer, lease_token uuid, created_at timestamptz)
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
            lease_until = now() + make_interval(secs => p_lease_seconds)
        WHERE j.id = (
          SELECT c.id FROM public.background_jobs c
          WHERE c.id = v_id AND (c.status = 'pending' OR (c.status = 'running' AND c.lease_until <= now()))
          FOR UPDATE SKIP LOCKED
        )
        RETURNING j.id, j.account_id, j.kind, j.payload, j.attempts, j.lease_token, j.created_at;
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

REVOKE ALL ON FUNCTION public.enqueue_background_jobs(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_background_job(jsonb, double precision) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.extend_background_job(bigint, uuid, double precision) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.finish_background_job(bigint, uuid, text, double precision, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_background_jobs(jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_background_job(jsonb, double precision) TO service_role;
GRANT EXECUTE ON FUNCTION public.extend_background_job(bigint, uuid, double precision) TO service_role;
GRANT EXECUTE ON FUNCTION public.finish_background_job(bigint, uuid, text, double precision, text) TO service_role;

-- ------------------------------------------------------------

INSERT INTO public.schema_release (version, bundle)
VALUES ('078', 'supabase/migrations/078_background_jobs.sql')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';
