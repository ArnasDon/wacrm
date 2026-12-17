-- ============================================================
-- 075_inbound_integrity
--
-- Lo que WhatsApp avisa queda guardado una vez y en orden:
--
--   1. El estado de un mensaje solo avanza, dentro de su empresa, y un
--      fallo conserva el motivo que da Meta.
--   2. Un estado que llega antes que su mensaje espera en
--      `pending_message_statuses` y se aplica al guardarlo.
--   3. Guardar un mensaje del cliente, actualizar su chat y decidir si es
--      el primero es una sola operación.
--
-- Se aplica ANTES de desplegar. Solo añade: la aplicación anterior sigue
-- escribiendo como hasta ahora. Idempotente. Ejecutar en una transacción.
-- ============================================================

SET LOCAL lock_timeout = '10s';

-- ------------------------------------------------------------
-- 1. Motivo del fallo. En campañas va a `error_message`, que ya existe.
-- ------------------------------------------------------------

ALTER TABLE public.messages
  ADD COLUMN IF NOT EXISTS error_code integer,
  ADD COLUMN IF NOT EXISTS error_title text,
  ADD COLUMN IF NOT EXISTS error_details text;

COMMENT ON COLUMN public.messages.error_code IS
  'Código de Meta cuando status = failed (075).';

-- ------------------------------------------------------------
-- 2. Escala de estados, común a mensajes y destinatarios de campaña.
--    Solo falla lo que aún no se entregó, y un fallo es definitivo.
-- ------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.message_status_advances(p_from text, p_to text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT CASE
    WHEN p_from = 'failed' THEN false
    WHEN p_to = 'failed' THEN p_from IN ('pending', 'sending', 'sent')
    ELSE coalesce(
      array_position(ARRAY['sent', 'delivered', 'read', 'replied'], p_to)
        > coalesce(array_position(ARRAY['sent', 'delivered', 'read', 'replied'], p_from), 0),
      false)
  END;
$$;

-- ------------------------------------------------------------
-- 3. Estados que llegan antes que su mensaje
-- ------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.pending_message_statuses (
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  wamid text NOT NULL,
  status text NOT NULL,
  status_at timestamptz NOT NULL,
  error_code integer,
  error_title text,
  error_details text,
  received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, wamid)
);

COMMENT ON TABLE public.pending_message_statuses IS
  'Estados de WhatsApp cuyo mensaje aún no está guardado. Se consumen al guardarlo y caducan al día (075).';

CREATE INDEX IF NOT EXISTS pending_message_statuses_received
  ON public.pending_message_statuses (account_id, received_at);

ALTER TABLE public.pending_message_statuses ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pending_message_statuses FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.pending_message_statuses TO service_role;

-- Quien aplica un estado y quien guarda el mensaje toman el mismo cerrojo:
-- el segundo siempre ve lo que hizo el primero.
CREATE OR REPLACE FUNCTION public.lock_message_status(p_account uuid, p_wamid text)
RETURNS void
LANGUAGE sql
SET search_path = ''
AS $$
  SELECT pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_account::text || ':' || p_wamid, 75));
$$;

CREATE OR REPLACE FUNCTION public.message_failure_text(p_code integer, p_title text, p_details text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT nullif(concat_ws(': ',
    nullif(concat_ws(' ', '[' || p_code || ']', p_title), ''), p_details), '');
$$;

-- Devuelve las conversaciones cuyo mensaje ha quedado en `p_status`.
CREATE OR REPLACE FUNCTION public.apply_message_status(
  p_account uuid,
  p_wamid text,
  p_status text,
  p_at timestamptz DEFAULT now(),
  p_error_code integer DEFAULT NULL,
  p_error_title text DEFAULT NULL,
  p_error_details text DEFAULT NULL
) RETURNS SETOF uuid
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_failed boolean := p_status = 'failed';
BEGIN
  IF p_status IS NULL OR p_status NOT IN ('sent', 'delivered', 'read', 'failed') THEN
    RETURN;
  END IF;
  PERFORM public.lock_message_status(p_account, p_wamid);

  -- `message_id` no es único: cada número tiene los suyos (009).
  UPDATE public.messages m
    SET status = p_status,
        error_code = CASE WHEN v_failed THEN p_error_code ELSE m.error_code END,
        error_title = CASE WHEN v_failed THEN p_error_title ELSE m.error_title END,
        error_details = CASE WHEN v_failed THEN p_error_details ELSE m.error_details END
    FROM public.conversations c
    WHERE m.message_id = p_wamid AND m.sender_type <> 'customer'
      AND c.id = m.conversation_id AND c.account_id = p_account
      AND public.message_status_advances(m.status, p_status);

  UPDATE public.broadcast_recipients r
    SET status = p_status,
        sent_at = CASE WHEN p_status = 'sent' THEN p_at ELSE r.sent_at END,
        delivered_at = CASE WHEN p_status = 'delivered' THEN p_at ELSE r.delivered_at END,
        read_at = CASE WHEN p_status = 'read' THEN p_at ELSE r.read_at END,
        error_message = CASE WHEN v_failed
          THEN coalesce(public.message_failure_text(p_error_code, p_error_title, p_error_details), r.error_message)
          ELSE r.error_message END
    FROM public.broadcasts b
    WHERE r.whatsapp_message_id = p_wamid
      AND b.id = r.broadcast_id AND b.account_id = p_account
      AND public.message_status_advances(r.status, p_status);

  IF NOT EXISTS (
    SELECT 1 FROM public.messages m JOIN public.conversations c ON c.id = m.conversation_id
    WHERE m.message_id = p_wamid AND c.account_id = p_account
  ) AND NOT EXISTS (
    SELECT 1 FROM public.broadcast_recipients r JOIN public.broadcasts b ON b.id = r.broadcast_id
    WHERE r.whatsapp_message_id = p_wamid AND b.account_id = p_account
  ) THEN
    INSERT INTO public.pending_message_statuses AS p
      (account_id, wamid, status, status_at, error_code, error_title, error_details)
    VALUES (p_account, p_wamid, p_status, coalesce(p_at, now()), p_error_code, p_error_title, p_error_details)
    ON CONFLICT (account_id, wamid) DO UPDATE
      SET status = EXCLUDED.status, status_at = EXCLUDED.status_at, error_code = EXCLUDED.error_code,
          error_title = EXCLUDED.error_title, error_details = EXCLUDED.error_details, received_at = now()
      WHERE public.message_status_advances(p.status, EXCLUDED.status);

    -- Mensajes que esta empresa envió desde otra herramienta: nunca se guardan.
    DELETE FROM public.pending_message_statuses p
      USING (
        SELECT account_id, wamid FROM public.pending_message_statuses
        WHERE account_id = p_account AND received_at < now() - interval '1 day'
        ORDER BY received_at LIMIT 100 FOR UPDATE SKIP LOCKED
      ) expired
      WHERE p.account_id = expired.account_id AND p.wamid = expired.wamid;
    RETURN;
  END IF;

  RETURN QUERY
    SELECT m.conversation_id FROM public.messages m
    JOIN public.conversations c ON c.id = m.conversation_id
    WHERE m.message_id = p_wamid AND m.sender_type <> 'customer'
      AND c.account_id = p_account AND m.status = p_status;
END;
$$;

-- SECURITY DEFINER: quien guarda el mensaje puede ser el navegador de un
-- miembro, que no lee la tabla de estados en espera.
CREATE OR REPLACE FUNCTION public.apply_pending_message_status()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_account uuid;
  v_pending public.pending_message_statuses%ROWTYPE;
BEGIN
  IF NEW.message_id IS NULL OR NEW.sender_type = 'customer' OR NEW.content_type = 'call' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.message_id IS NOT DISTINCT FROM OLD.message_id THEN
    RETURN NEW;
  END IF;

  SELECT account_id INTO v_account FROM public.conversations WHERE id = NEW.conversation_id;
  IF v_account IS NULL THEN RETURN NEW; END IF;

  PERFORM public.lock_message_status(v_account, NEW.message_id);
  DELETE FROM public.pending_message_statuses
    WHERE account_id = v_account AND wamid = NEW.message_id
    RETURNING * INTO v_pending;
  IF FOUND AND public.message_status_advances(NEW.status, v_pending.status) THEN
    NEW.status := v_pending.status;
    NEW.error_code := v_pending.error_code;
    NEW.error_title := v_pending.error_title;
    NEW.error_details := v_pending.error_details;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.apply_pending_recipient_status()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_account uuid;
  v_pending public.pending_message_statuses%ROWTYPE;
BEGIN
  IF NEW.whatsapp_message_id IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND NEW.whatsapp_message_id IS NOT DISTINCT FROM OLD.whatsapp_message_id THEN
    RETURN NEW;
  END IF;

  SELECT account_id INTO v_account FROM public.broadcasts WHERE id = NEW.broadcast_id;
  IF v_account IS NULL THEN RETURN NEW; END IF;

  PERFORM public.lock_message_status(v_account, NEW.whatsapp_message_id);
  DELETE FROM public.pending_message_statuses
    WHERE account_id = v_account AND wamid = NEW.whatsapp_message_id
    RETURNING * INTO v_pending;
  IF FOUND AND public.message_status_advances(NEW.status, v_pending.status) THEN
    NEW.status := v_pending.status;
    CASE v_pending.status
      WHEN 'delivered' THEN NEW.delivered_at := v_pending.status_at;
      WHEN 'read' THEN NEW.read_at := v_pending.status_at;
      WHEN 'failed' THEN NEW.error_message := coalesce(public.message_failure_text(
        v_pending.error_code, v_pending.error_title, v_pending.error_details), NEW.error_message);
      ELSE NULL;
    END CASE;
  END IF;
  RETURN NEW;
END;
$$;

-- El nombre importa: corre antes que `prepare_inbox_message`, que bloquea la
-- conversación, para que todos tomen los cerrojos en el mismo orden.
DROP TRIGGER IF EXISTS apply_pending_message_status ON public.messages;
CREATE TRIGGER apply_pending_message_status
  BEFORE INSERT OR UPDATE OF message_id ON public.messages
  FOR EACH ROW EXECUTE FUNCTION public.apply_pending_message_status();

DROP TRIGGER IF EXISTS apply_pending_recipient_status ON public.broadcast_recipients;
CREATE TRIGGER apply_pending_recipient_status
  BEFORE INSERT OR UPDATE OF whatsapp_message_id ON public.broadcast_recipients
  FOR EACH ROW EXECUTE FUNCTION public.apply_pending_recipient_status();

-- ------------------------------------------------------------
-- 4. Guardar un mensaje del cliente
-- ------------------------------------------------------------

ALTER TABLE public.conversations
  ADD COLUMN IF NOT EXISTS first_inbound_at timestamptz;

-- Sin relleno masivo: actualizar todas las conversaciones cambiaría su
-- `updated_at` y avisaría a todas las bandejas abiertas.
COMMENT ON COLUMN public.conversations.first_inbound_at IS
  'Primer mensaje del cliente. Se completa con el primero que llega desde la 075; NULL no significa que nunca escribiera.';

-- Devuelve si es el primer mensaje del cliente en esta conversación. Una
-- entrega repetida falla con 23505, como hace `prepare_inbox_message`.
CREATE OR REPLACE FUNCTION public.record_inbound_message(
  p_account uuid,
  p_conversation uuid,
  p_wamid text,
  p_at timestamptz,
  p_content_type text,
  p_content_text text,
  p_preview text,
  p_media_url text DEFAULT NULL,
  p_reply_to uuid DEFAULT NULL,
  p_interactive_reply_id text DEFAULT NULL
) RETURNS boolean
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_first boolean;
BEGIN
  SELECT c.first_inbound_at IS NULL INTO v_first
    FROM public.conversations c
    WHERE c.id = p_conversation AND c.account_id = p_account
    FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Conversation not found' USING ERRCODE = 'P0002';
  END IF;
  v_first := v_first AND NOT EXISTS (
    SELECT 1 FROM public.messages m WHERE m.conversation_id = p_conversation AND m.sender_type = 'customer');

  INSERT INTO public.messages (conversation_id, sender_type, content_type, content_text, media_url,
    message_id, status, created_at, reply_to_message_id, interactive_reply_id)
  VALUES (p_conversation, 'customer', p_content_type, p_content_text, p_media_url,
    p_wamid, 'delivered', p_at, p_reply_to, p_interactive_reply_id);

  UPDATE public.conversations c
    SET last_message_text = p_preview,
        last_message_at = now(),
        updated_at = now(),
        first_inbound_at = coalesce(c.first_inbound_at, (
          SELECT min(m.created_at) FROM public.messages m
          WHERE m.conversation_id = p_conversation AND m.sender_type = 'customer'))
    WHERE c.id = p_conversation;

  -- Quien vuelve a escribir termina el aplazamiento: el equipo lo esperaba.
  -- Los demás chats pendientes o cerrados conservan su estado.
  UPDATE public.conversations
    SET status = 'open', snoozed_until = NULL
    WHERE id = p_conversation AND status = 'pending' AND snoozed_until IS NOT NULL;

  RETURN v_first;
END;
$$;

-- ------------------------------------------------------------
-- 5. Solo el servidor
-- ------------------------------------------------------------

REVOKE ALL ON FUNCTION public.message_status_advances(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lock_message_status(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.message_failure_text(integer, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.apply_message_status(uuid, text, text, timestamptz, integer, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.apply_pending_message_status() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.apply_pending_recipient_status() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.record_inbound_message(uuid, uuid, text, timestamptz, text, text, text, text, uuid, text) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.message_status_advances(text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.lock_message_status(uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.message_failure_text(integer, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.apply_message_status(uuid, text, text, timestamptz, integer, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.record_inbound_message(uuid, uuid, text, timestamptz, text, text, text, text, uuid, text) TO service_role;

-- ------------------------------------------------------------

INSERT INTO public.schema_release (version, bundle)
VALUES ('075', 'supabase/migrations/075_inbound_integrity.sql')
ON CONFLICT (version) DO NOTHING;
