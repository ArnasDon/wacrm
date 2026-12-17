-- ============================================================
-- 085_data_lifecycle
--
--   1. Borrar la cuenta de acceso de una persona no borra datos de la
--      empresa: `user_id` pasa a ser un autor que puede faltar.
--   2. Al borrar una conversación quedan anotados sus archivos, para que el
--      servidor los quite de Storage, y se descarta lo pendiente de ella.
--   3. Al borrar un contacto se vacía lo que las cascadas no alcanzan.
--
-- Se aplica ANTES de desplegar. La aplicación anterior sigue funcionando y ya
-- deja menos rastro al borrar; los archivos esperan en la cola a la nueva.
-- Necesita la 078, la 079 y la 080. Idempotente. Ejecutar en una transacción.
-- ============================================================

SET LOCAL lock_timeout = '3s';

-- ------------------------------------------------------------
-- 1. Autoría (PRIV-002)
--
-- Se conserva la cascada en lo que es de la persona: perfil, presencia,
-- horario, avisos y dispositivos.
-- ------------------------------------------------------------

DO $$
DECLARE
  v_table text;
  v_name text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY[
    'contacts', 'contact_notes', 'tags', 'custom_fields', 'conversations', 'whatsapp_config',
    'message_templates', 'quick_replies', 'pipelines', 'deals', 'broadcasts', 'automations',
    'automation_logs', 'automation_pending_executions', 'flows', 'flow_runs'
  ] LOOP
    SELECT c.conname INTO v_name
      FROM pg_catalog.pg_constraint c
      JOIN pg_catalog.pg_attribute a ON a.attrelid = c.conrelid AND c.conkey = ARRAY[a.attnum]
      WHERE c.conrelid = format('public.%I', v_table)::regclass AND c.contype = 'f'
        AND c.confrelid = 'auth.users'::regclass AND a.attname = 'user_id' AND c.confdeltype <> 'n';
    CONTINUE WHEN v_name IS NULL;
    EXECUTE format(
      'ALTER TABLE public.%1$I ALTER COLUMN user_id DROP NOT NULL, DROP CONSTRAINT %2$I,
         ADD CONSTRAINT %2$I FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE SET NULL',
      v_table, v_name);
    EXECUTE format('COMMENT ON COLUMN public.%I.user_id IS %L', v_table,
      'Quién creó la fila. Nulo si su cuenta ya no existe. La empresa es account_id.');
  END LOOP;
END;
$$;

-- ------------------------------------------------------------
-- 2. Conversaciones (PRIV-003)
-- ------------------------------------------------------------

-- Ruta dentro de `chat-media`, tal como va en la URL, si el archivo está en
-- la carpeta de la empresa.
CREATE OR REPLACE FUNCTION public.chat_media_path(p_url text, p_account uuid)
RETURNS text
LANGUAGE sql IMMUTABLE
SET search_path = ''
AS $$
  SELECT path FROM (SELECT substring(p_url FROM '/chat-media/([^?#]+)') AS path) AS found
  WHERE starts_with(path, 'account-' || p_account || '/');
$$;

-- De esas rutas, las que ya no usa nadie en la empresa.
CREATE OR REPLACE FUNCTION public.unused_chat_media(p_account uuid, p_paths text[])
RETURNS SETOF text
LANGUAGE sql STABLE
SET search_path = ''
AS $$
  WITH sent AS (
    SELECT DISTINCT public.chat_media_path(m.media_url, p_account) AS path
    FROM public.messages m JOIN public.conversations c ON c.id = m.conversation_id
    WHERE c.account_id = p_account AND m.media_url LIKE '%/chat-media/%'
  ), configured AS (
    SELECT header_media_url AS value FROM public.message_templates WHERE account_id = p_account
    UNION ALL
    SELECT header_media_url FROM public.broadcasts WHERE account_id = p_account
    UNION ALL
    SELECT concat(content_text, interactive_payload) FROM public.quick_replies WHERE account_id = p_account
    UNION ALL
    SELECT s.step_config::text FROM public.automation_steps s
      JOIN public.automations a ON a.id = s.automation_id WHERE a.account_id = p_account
    UNION ALL
    SELECT n.config::text FROM public.flow_nodes n
      JOIN public.flows f ON f.id = n.flow_id WHERE f.account_id = p_account
    UNION ALL
    -- Enviado a otra persona y todavía sin guardar.
    SELECT payload ->> 'media_url' FROM public.background_jobs
      WHERE account_id = p_account AND kind = 'message.save' AND status <> 'done'
  )
  SELECT p.path FROM unnest(p_paths) AS p(path)
  WHERE NOT EXISTS (SELECT 1 FROM sent WHERE sent.path = p.path)
    AND NOT EXISTS (SELECT 1 FROM configured WHERE strpos(configured.value, p.path) > 0);
$$;

CREATE OR REPLACE FUNCTION public.release_conversation_data()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  -- Si se borra la empresa entera, su cola se va con ella.
  IF NOT EXISTS (SELECT 1 FROM public.accounts WHERE id = OLD.account_id) THEN RETURN OLD; END IF;

  DELETE FROM public.background_jobs
    WHERE account_id = OLD.account_id AND status <> 'done' AND strpos(payload::text, OLD.id::text) > 0;

  INSERT INTO public.background_jobs (account_id, kind, payload)
  SELECT OLD.account_id, 'storage.delete', jsonb_build_object('paths', jsonb_agg(path))
  FROM (
    SELECT path, (row_number() OVER (ORDER BY path) - 1) / 100 AS batch
    FROM (
      SELECT DISTINCT public.chat_media_path(media_url, OLD.account_id) AS path
      FROM public.messages WHERE conversation_id = OLD.id AND media_url IS NOT NULL
    ) AS files
    WHERE path IS NOT NULL
  ) AS batches
  GROUP BY batch;
  RETURN OLD;
END;
$$;

CREATE OR REPLACE TRIGGER release_conversation_data
  BEFORE DELETE ON public.conversations
  FOR EACH ROW EXECUTE FUNCTION public.release_conversation_data();

-- ------------------------------------------------------------
-- 3. Contactos (PRIV-003)
-- ------------------------------------------------------------

-- El contenido de un trabajo sin lo que trae de una persona, conocida por su
-- teléfono o su identificador de WhatsApp. NULL si no era de nadie más.
CREATE OR REPLACE FUNCTION public.without_person(p_value jsonb, p_ids text[])
RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  v_key text;
  v_item jsonb;
  v_rest jsonb;
  v_result jsonb;
BEGIN
  CASE jsonb_typeof(p_value)
  WHEN 'array' THEN
    v_result := '[]'::jsonb;
    FOR v_item IN SELECT value FROM jsonb_array_elements(p_value) LOOP
      v_rest := public.without_person(v_item, p_ids);
      IF v_rest IS NOT NULL THEN v_result := v_result || jsonb_build_array(v_rest); END IF;
    END LOOP;
  WHEN 'object' THEN
    v_result := '{}'::jsonb;
    FOR v_key, v_item IN SELECT key, value FROM jsonb_each(p_value) LOOP
      IF v_key IN ('from', 'to', 'wa_id', 'recipient_id', 'from_user_id', 'user_id', 'recipient_user_id', 'previous_user_id') AND v_item #>> '{}' = ANY (p_ids) THEN
        RETURN NULL;
      END IF;
      v_rest := public.without_person(v_item, p_ids);
      IF v_rest IS NOT NULL THEN
        v_result := v_result || jsonb_build_object(v_key, v_rest);
      ELSIF v_key IN ('message', 'status') THEN
        RETURN NULL;
      END IF;
    END LOOP;
  ELSE
    v_result := p_value;
  END CASE;
  RETURN v_result;
END;
$$;

CREATE OR REPLACE FUNCTION public.clear_contact_traces()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_phone text := nullif(OLD.phone_normalized, '');
  v_ids text[];
  v_job record;
  v_rest jsonb;
  v_text text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.accounts WHERE id = OLD.account_id) THEN RETURN OLD; END IF;

  -- Al unir dos fichas, el número sigue siendo de la que queda.
  IF EXISTS (
    SELECT 1 FROM public.contacts
    WHERE account_id = OLD.account_id AND phone_normalized = v_phone AND id <> OLD.id
  ) THEN v_phone := NULL; END IF;
  -- `wa_user_id`: quien escribe sin mostrar su número. La columna puede no estar.
  v_ids := array_remove(ARRAY[v_phone, nullif(to_jsonb(OLD) ->> 'wa_user_id', '')], NULL);

  DELETE FROM public.notifications WHERE contact_id = OLD.id;

  -- Campañas. Primero la campaña y después la persona, como quien envía.
  PERFORM 1 FROM public.broadcasts
    WHERE id IN (SELECT broadcast_id FROM public.broadcast_recipients WHERE contact_id = OLD.id AND status = 'pending')
    ORDER BY id FOR NO KEY UPDATE;
  UPDATE public.broadcast_recipients
    SET send_params = NULL,
        outcome_code = CASE WHEN status = 'pending' THEN 'contact_deleted' ELSE outcome_code END,
        status = CASE WHEN status = 'pending' THEN 'skipped' ELSE status END
    WHERE contact_id = OLD.id AND (send_params IS NOT NULL OR status = 'pending');

  -- Bajas: se queda solo el número, que es lo que impide volver a escribirle.
  IF v_phone IS NOT NULL THEN
    INSERT INTO public.broadcast_opt_outs (account_id, phone_normalized, source, created_by, created_at)
      SELECT OLD.account_id, v_phone, source, created_by, created_at
      FROM public.broadcast_opt_outs
      WHERE account_id = OLD.account_id AND contact_id = OLD.id AND revoked_at IS NULL
      LIMIT 1
      ON CONFLICT DO NOTHING;
  END IF;
  DELETE FROM public.broadcast_opt_outs
    WHERE account_id = OLD.account_id AND contact_id = OLD.id
      AND (phone_normalized IS NULL OR revoked_at IS NOT NULL);

  -- Negocios: quedan importe, etapa y fechas.
  UPDATE public.deals SET notes = NULL WHERE contact_id = OLD.id AND notes IS NOT NULL;
  FOR v_text IN
    -- Lo más largo primero: «+51 999» antes que «999».
    SELECT btrim(value) FROM unnest(ARRAY[
      OLD.name, OLD.email, OLD.phone, '+' || OLD.phone_normalized, OLD.phone_normalized
    ]) AS value
    WHERE char_length(btrim(value)) >= 3 ORDER BY char_length(value) DESC
  LOOP
    UPDATE public.deals
      SET title = regexp_replace(title,
        '(?<!\w)' || regexp_replace(v_text, '([^[:alnum:][:space:]])', '\\\1', 'g') || '(?!\w)',
        '[contacto eliminado]', 'gi')
      WHERE contact_id = OLD.id AND strpos(lower(title), lower(v_text)) > 0;
  END LOOP;

  DELETE FROM public.whatsapp_call_grants WHERE account_id = OLD.account_id AND recipient = v_phone;

  -- Trabajos: los que hablan de su ficha y los que traen lo que entregó Meta.
  DELETE FROM public.background_jobs
    WHERE account_id = OLD.account_id AND status <> 'done' AND strpos(payload::text, OLD.id::text) > 0;
  FOR v_job IN
    SELECT id, kind, payload FROM public.background_jobs
    WHERE account_id = OLD.account_id AND status <> 'done' AND kind LIKE 'whatsapp.%'
      AND EXISTS (SELECT 1 FROM unnest(v_ids) AS person WHERE strpos(payload::text, person) > 0)
    FOR UPDATE
  LOOP
    v_rest := public.without_person(v_job.payload, v_ids);
    CONTINUE WHEN v_rest = v_job.payload;
    IF v_rest IS NULL OR v_rest = '[]'::jsonb OR v_job.kind NOT IN ('whatsapp.delivery', 'whatsapp.status') THEN
      DELETE FROM public.background_jobs WHERE id = v_job.id;
    ELSE
      UPDATE public.background_jobs SET payload = v_rest WHERE id = v_job.id;
    END IF;
  END LOOP;
  -- La fila terminada se queda: impide guardar otra vez el mismo mensaje.
  UPDATE public.background_jobs SET order_key = NULL
    WHERE account_id = OLD.account_id AND status = 'done' AND order_key = ANY (v_ids);
  RETURN OLD;
END;
$$;

CREATE OR REPLACE TRIGGER clear_contact_traces
  BEFORE DELETE ON public.contacts
  FOR EACH ROW EXECUTE FUNCTION public.clear_contact_traces();

-- ------------------------------------------------------------
-- Permisos: solo el servidor
-- ------------------------------------------------------------

REVOKE ALL ON FUNCTION public.chat_media_path(text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.unused_chat_media(uuid, text[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.without_person(jsonb, text[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.release_conversation_data() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.clear_contact_traces() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_media_path(text, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.unused_chat_media(uuid, text[]) TO service_role;

-- ------------------------------------------------------------

INSERT INTO public.schema_release (version, bundle)
VALUES ('085', 'supabase/migrations/085_data_lifecycle.sql')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';
