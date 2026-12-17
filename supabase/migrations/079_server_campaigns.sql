-- ============================================================
-- 079_server_campaigns
--
--   1. Una plantilla por empresa, nombre e idioma (antes, por autor).
--   2. Campañas que envía el servidor: cada destinatario se reserva antes de
--      llamar a Meta, y se pueden pausar, reanudar y cancelar.
--   3. `broadcast_opt_outs`: quién no quiere campañas. Se comprueba al enviar.
--   4. `send_requests`: una petición repetida con la misma clave devuelve el
--      mismo resultado.
--
-- Se aplica ANTES de desplegar. La aplicación anterior sigue funcionando: sus
-- campañas nacen con `delivery_mode = 'browser'` y el servidor no las toca.
-- Necesita la 078. Idempotente. Ejecutar en una transacción.
-- ============================================================

SET LOCAL lock_timeout = '3s';

-- ------------------------------------------------------------
-- 1. Plantillas
-- ------------------------------------------------------------

-- De cada grupo queda la que Meta conoce y tiene aprobada; si hay varias, la
-- más reciente. Sin idioma cuenta como en_US.
DELETE FROM public.message_templates t
USING (
  SELECT id, row_number() OVER (
    PARTITION BY account_id, name, coalesce(language, 'en_US')
    ORDER BY (meta_template_id IS NOT NULL AND meta_template_id NOT LIKE 'dry-run-%') DESC,
      (status = 'APPROVED') DESC, updated_at DESC NULLS LAST, id
  ) AS position
  FROM public.message_templates
) ranked
WHERE ranked.id = t.id AND ranked.position > 1;

-- El índice por autor abarca todas sus empresas: si ya tiene la misma en_US en
-- otra, esta se queda como estaba.
UPDATE public.message_templates t SET language = 'en_US'
WHERE t.language IS NULL AND NOT EXISTS (
  SELECT FROM public.message_templates o
  WHERE o.user_id = t.user_id AND o.name = t.name AND o.id <> t.id
    AND (o.language = 'en_US' OR (o.language IS NULL AND o.id < t.id))
);

-- El índice por autor se conserva: la aplicación anterior guarda con él.
CREATE UNIQUE INDEX IF NOT EXISTS message_templates_account_name_language_key
  ON public.message_templates (account_id, name, language);

-- ------------------------------------------------------------
-- 2. Campañas
-- ------------------------------------------------------------

ALTER TABLE public.broadcasts
  ADD COLUMN IF NOT EXISTS delivery_mode text NOT NULL DEFAULT 'browser',
  ADD COLUMN IF NOT EXISTS header_media_url text,
  ADD COLUMN IF NOT EXISTS pause_reason text;
ALTER TABLE public.broadcasts DROP CONSTRAINT IF EXISTS broadcasts_delivery_mode_check;
ALTER TABLE public.broadcasts ADD CONSTRAINT broadcasts_delivery_mode_check
  CHECK (delivery_mode IN ('browser', 'server'));
ALTER TABLE public.broadcasts DROP CONSTRAINT IF EXISTS broadcasts_status_check;
ALTER TABLE public.broadcasts ADD CONSTRAINT broadcasts_status_check
  CHECK (status IN ('draft', 'scheduled', 'sending', 'paused', 'sent', 'failed', 'cancelled'));

ALTER TABLE public.broadcast_recipients
  ADD COLUMN IF NOT EXISTS send_params jsonb,
  ADD COLUMN IF NOT EXISTS attempted_at timestamptz,
  ADD COLUMN IF NOT EXISTS outcome_code text;
ALTER TABLE public.broadcast_recipients DROP CONSTRAINT IF EXISTS broadcast_recipients_status_check;
ALTER TABLE public.broadcast_recipients ADD CONSTRAINT broadcast_recipients_status_check
  CHECK (status IN ('pending', 'sending', 'sent', 'delivered', 'read', 'replied', 'failed', 'unconfirmed', 'skipped'));

COMMENT ON COLUMN public.broadcast_recipients.status IS
  'sending: reservado, Meta puede haberlo recibido ya. unconfirmed: no se sabe si llegó; no se reenvía solo. skipped: no se le envió a propósito.';
COMMENT ON COLUMN public.broadcast_recipients.send_params IS
  'Valores de la plantilla para esta persona. Se borran al enviarse.';

CREATE INDEX IF NOT EXISTS idx_broadcast_recipients_pending
  ON public.broadcast_recipients (broadcast_id, id) WHERE status = 'pending';

-- ------------------------------------------------------------
-- 3. Bajas
-- ------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.broadcast_opt_outs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  contact_id uuid REFERENCES public.contacts(id) ON DELETE SET NULL,
  phone_normalized text CHECK (phone_normalized <> ''),
  source text NOT NULL CHECK (source IN ('keyword', 'manual')),
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  revoked_at timestamptz
);
COMMENT ON TABLE public.broadcast_opt_outs IS
  'Quién no quiere campañas. Vale también por teléfono, para que la baja sobreviva a fusionar o volver a importar el contacto. Volver a admitirlas cierra la fila, no la borra.';

CREATE UNIQUE INDEX IF NOT EXISTS broadcast_opt_outs_phone
  ON public.broadcast_opt_outs (account_id, phone_normalized) WHERE revoked_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS broadcast_opt_outs_contact
  ON public.broadcast_opt_outs (account_id, contact_id) WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS public.broadcast_settings (
  account_id uuid PRIMARY KEY REFERENCES public.accounts(id) ON DELETE CASCADE,
  opt_out_keywords text[] CHECK (cardinality(opt_out_keywords) <= 30),
  updated_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON COLUMN public.broadcast_settings.opt_out_keywords IS
  'Mensajes que dan de baja de las campañas. NULL: los de la aplicación. Vacío: ninguno.';

ALTER TABLE public.broadcast_opt_outs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.broadcast_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.broadcast_opt_outs, public.broadcast_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.broadcast_opt_outs, public.broadcast_settings TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.broadcast_opt_outs, public.broadcast_settings TO service_role;

DROP POLICY IF EXISTS broadcast_opt_outs_select ON public.broadcast_opt_outs;
CREATE POLICY broadcast_opt_outs_select ON public.broadcast_opt_outs FOR SELECT TO authenticated
  USING (account_id = (SELECT public.permitted_account('contacts.read')));
DROP POLICY IF EXISTS broadcast_settings_select ON public.broadcast_settings;
CREATE POLICY broadcast_settings_select ON public.broadcast_settings FOR SELECT TO authenticated
  USING (public.is_account_member(account_id));

-- Contactos de baja que puede ver quien pregunta (decide RLS).
CREATE OR REPLACE FUNCTION public.broadcast_opted_out_contacts()
RETURNS TABLE (id uuid)
LANGUAGE sql STABLE
SET search_path = ''
AS $$
  SELECT c.id FROM public.broadcast_opt_outs o
    JOIN public.contacts c ON c.id = o.contact_id AND c.account_id = o.account_id
    WHERE o.revoked_at IS NULL
  UNION
  SELECT c.id FROM public.broadcast_opt_outs o
    JOIN public.contacts c ON c.account_id = o.account_id AND c.phone_normalized = o.phone_normalized
    WHERE o.revoked_at IS NULL;
$$;

-- Devuelve true si cambió algo.
CREATE OR REPLACE FUNCTION public.set_broadcast_opt_out(
  p_account uuid, p_contact uuid, p_opted_out boolean, p_source text, p_user uuid DEFAULT NULL
) RETURNS boolean
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_phone text;
BEGIN
  SELECT nullif(phone_normalized, '') INTO v_phone
    FROM public.contacts WHERE id = p_contact AND account_id = p_account;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Contact not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_opted_out THEN
    INSERT INTO public.broadcast_opt_outs (account_id, contact_id, phone_normalized, source, created_by)
      VALUES (p_account, p_contact, v_phone, p_source, p_user)
      ON CONFLICT DO NOTHING;
  ELSE
    UPDATE public.broadcast_opt_outs SET revoked_at = now(), revoked_by = p_user
      WHERE account_id = p_account AND revoked_at IS NULL
        AND (contact_id = p_contact OR phone_normalized = v_phone);
  END IF;
  RETURN FOUND;
END;
$$;

-- ------------------------------------------------------------
-- 4. Envío de una campaña
-- ------------------------------------------------------------

-- Deja un trabajo en espera si la campaña está en marcha y no tiene ninguno.
CREATE OR REPLACE FUNCTION public.queue_broadcast(p_account uuid, p_broadcast uuid, p_delay_seconds double precision DEFAULT 0)
RETURNS boolean
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  PERFORM 1 FROM public.broadcasts
    WHERE id = p_broadcast AND account_id = p_account AND delivery_mode = 'server' AND status = 'sending'
    FOR NO KEY UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.background_jobs
    WHERE account_id = p_account AND kind = 'campaign.send' AND order_key = p_broadcast::text AND status = 'pending'
  ) THEN
    PERFORM public.enqueue_background_jobs(jsonb_build_array(jsonb_build_object(
      'account_id', p_account, 'kind', 'campaign.send', 'order_key', p_broadcast,
      'payload', jsonb_build_object('broadcastId', p_broadcast),
      'run_at', now() + make_interval(secs => p_delay_seconds))));
  END IF;
  RETURN true;
END;
$$;

-- Empieza o reanuda. Devuelve false si la campaña no estaba en pausa o si su
-- lista de destinatarios quedó a medias.
CREATE OR REPLACE FUNCTION public.start_broadcast(p_account uuid, p_broadcast uuid)
RETURNS boolean
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  UPDATE public.broadcasts SET status = 'sending', pause_reason = NULL
    WHERE id = p_broadcast AND account_id = p_account AND delivery_mode = 'server' AND status = 'paused'
      AND total_recipients = (SELECT count(*) FROM public.broadcast_recipients r WHERE r.broadcast_id = p_broadcast);
  IF NOT FOUND THEN RETURN false; END IF;
  RETURN public.queue_broadcast(p_account, p_broadcast);
END;
$$;

-- Reserva a la siguiente persona. `state`: send (hay que enviarle), done (no
-- queda nadie y la campaña se cerró) o stopped (en pausa, cancelada o borrada).
CREATE OR REPLACE FUNCTION public.claim_broadcast_recipient(p_account uuid, p_broadcast uuid)
RETURNS TABLE (state text, recipient_id uuid, phone text, send_params jsonb)
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_next record;
  v_code text;
BEGIN
  -- Con la fila de la campaña bloqueada, una pausa vale desde el siguiente envío.
  PERFORM 1 FROM public.broadcasts b
    WHERE b.id = p_broadcast AND b.account_id = p_account AND b.delivery_mode = 'server' AND b.status = 'sending'
    FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'stopped', NULL::uuid, NULL::text, NULL::jsonb;
    RETURN;
  END IF;

  LOOP
    SELECT r.id, r.contact_id, r.send_params, c.phone_normalized AS contact_phone,
        coalesce(nullif(regexp_replace(r.send_params->>'to', '\D', '', 'g'), ''), nullif(c.phone_normalized, '')) AS phone
      INTO v_next
      FROM public.broadcast_recipients r
      LEFT JOIN public.contacts c ON c.id = r.contact_id AND c.account_id = p_account
      WHERE r.broadcast_id = p_broadcast AND r.status = 'pending'
      ORDER BY r.id LIMIT 1
      FOR NO KEY UPDATE OF r;
    EXIT WHEN NOT FOUND;

    v_code := CASE
      WHEN v_next.contact_phone IS NULL THEN 'contact_deleted'
      WHEN v_next.phone IS NULL THEN 'no_phone'
      WHEN EXISTS (
        SELECT 1 FROM public.broadcast_opt_outs o
        WHERE o.account_id = p_account AND o.revoked_at IS NULL
          AND (o.contact_id = v_next.contact_id OR o.phone_normalized IN (v_next.contact_phone, v_next.phone))
      ) THEN 'opted_out'
    END;
    IF v_code IS NULL THEN
      UPDATE public.broadcast_recipients r SET status = 'sending', attempted_at = now() WHERE r.id = v_next.id;
      RETURN QUERY SELECT 'send', v_next.id, v_next.phone, v_next.send_params;
      RETURN;
    END IF;
    UPDATE public.broadcast_recipients r
      SET status = CASE v_code WHEN 'no_phone' THEN 'failed' ELSE 'skipped' END,
          outcome_code = v_code, send_params = NULL
      WHERE r.id = v_next.id;
  END LOOP;

  UPDATE public.broadcasts b SET status = CASE
      WHEN NOT EXISTS (
        SELECT 1 FROM public.broadcast_recipients r
        WHERE r.broadcast_id = p_broadcast AND r.status NOT IN ('failed', 'skipped')
      ) AND EXISTS (
        SELECT 1 FROM public.broadcast_recipients r WHERE r.broadcast_id = p_broadcast AND r.status = 'failed'
      ) THEN 'failed' ELSE 'sent' END
    WHERE b.id = p_broadcast;
  RETURN QUERY SELECT 'done', NULL::uuid, NULL::text, NULL::jsonb;
END;
$$;

-- Detiene para siempre. Vale también para las que dejó a medias un navegador.
CREATE OR REPLACE FUNCTION public.cancel_broadcast(p_account uuid, p_broadcast uuid)
RETURNS boolean
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  UPDATE public.broadcasts SET status = 'cancelled', pause_reason = NULL
    WHERE id = p_broadcast AND account_id = p_account AND status IN ('sending', 'paused');
  IF NOT FOUND THEN RETURN false; END IF;
  UPDATE public.broadcast_recipients SET status = 'skipped', outcome_code = 'cancelled', send_params = NULL
    WHERE broadcast_id = p_broadcast AND status = 'pending';
  RETURN true;
END;
$$;

-- ------------------------------------------------------------
-- 5. Peticiones de envío
-- ------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.send_requests (
  -- El mensaje o la campaña que resulta lleva este mismo identificador.
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  scope text NOT NULL CHECK (char_length(scope) BETWEEN 1 AND 40),
  idempotency_key text CHECK (char_length(idempotency_key) BETWEEN 1 AND 255),
  request_hash text,
  status text NOT NULL DEFAULT 'sending' CHECK (status IN ('sending', 'done', 'unconfirmed')),
  whatsapp_message_id text,
  response_status integer,
  response jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
COMMENT ON TABLE public.send_requests IS
  'Se escribe antes de llamar a Meta. Con clave, repetir la petición devuelve la misma respuesta. Sin contenido del mensaje.';
CREATE UNIQUE INDEX IF NOT EXISTS send_requests_key
  ON public.send_requests (account_id, scope, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS send_requests_created ON public.send_requests (created_at);

ALTER TABLE public.send_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.send_requests FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.send_requests TO service_role;

-- ------------------------------------------------------------

REVOKE ALL ON FUNCTION public.broadcast_opted_out_contacts() FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.broadcast_opted_out_contacts() TO authenticated;
REVOKE ALL ON FUNCTION public.set_broadcast_opt_out(uuid, uuid, boolean, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.queue_broadcast(uuid, uuid, double precision) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.start_broadcast(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_broadcast_recipient(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.cancel_broadcast(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_broadcast_opt_out(uuid, uuid, boolean, text, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.queue_broadcast(uuid, uuid, double precision) TO service_role;
GRANT EXECUTE ON FUNCTION public.start_broadcast(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_broadcast_recipient(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.cancel_broadcast(uuid, uuid) TO service_role;

INSERT INTO public.schema_release (version, bundle)
VALUES ('079', 'supabase/migrations/079_server_campaigns.sql')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';
