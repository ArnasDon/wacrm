-- 076_predictable_ai
--
-- La IA dice por qué contesta o calla, y calla cuando debe:
--   1. `ai_reply_dispatches` guarda resultado, motivo y código de error de cada
--      mensaje entrante, también de los que no llegan a generar nada.
--   2. `reserve_ai_reply` no envía si una persona ya contestó.
--   3. `transfer_ai_request` pasa el chat a una persona en un solo paso, sea
--      cual sea el orden en que se procesen los mensajes.
--   4. Un fallo técnico pausa 15 minutos, no hasta el día siguiente.
--   5. `transfer_flow_conversation`: la transferencia de un flujo también pausa
--      la IA y avisa al equipo.
--   6. La base de conocimiento encuentra palabras sin tilde y en singular, se
--      reindexa en una transacción y reintenta los vectores que faltan.
--   7. Retirar la autorización cancela los resúmenes de llamada pendientes.
--   8. Los resúmenes amplían la nota anterior y se reparten entre empresas.
--
-- Va ANTES de desplegar. Ninguna función cambia de firma: la aplicación
-- anterior sigue funcionando. Se puede ejecutar más de una vez.
--
-- Por qué calló la IA, por empresa, en los últimos 7 días:
--   SELECT account_id, outcome, reason, error_code, count(*)
--   FROM public.ai_reply_dispatches
--   WHERE created_at > now() - interval '7 days'
--   GROUP BY 1, 2, 3, 4 ORDER BY 1, 5 DESC;
-- `outcome` nulo: empezó y no terminó (el proceso se detuvo a medias).

SET LOCAL lock_timeout = '3s';

-- ------------------------------------------------------------
-- 1. Resultado de cada mensaje
-- ------------------------------------------------------------
ALTER TABLE public.ai_reply_dispatches
  ADD COLUMN IF NOT EXISTS outcome text CHECK (outcome ~ '^[a-z_]{1,40}$'),
  ADD COLUMN IF NOT EXISTS reason text CHECK (reason ~ '^[a-z_]{1,40}$'),
  ADD COLUMN IF NOT EXISTS error_code text CHECK (char_length(error_code) <= 60),
  ADD COLUMN IF NOT EXISTS claimed boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS created_at timestamptz,
  ADD COLUMN IF NOT EXISTS finished_at timestamptz;
UPDATE public.ai_reply_dispatches SET created_at = activity_at WHERE created_at IS NULL;
ALTER TABLE public.ai_reply_dispatches
  ALTER COLUMN created_at SET DEFAULT now(),
  ALTER COLUMN created_at SET NOT NULL;

COMMENT ON COLUMN public.ai_reply_dispatches.outcome IS
  'replied, transferred, failed, ai_off, automation_active, attachment_unsupported, assigned, paused, human_replied, superseded, outdated, too_old, reply_limit, rate_limited, empty_context, contact_unavailable';
COMMENT ON COLUMN public.ai_reply_dispatches.claimed IS
  'false: se descartó antes de empezar; el mismo mensaje todavía podría atenderse';

CREATE INDEX IF NOT EXISTS ai_reply_dispatches_account_created
  ON public.ai_reply_dispatches(account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ai_reply_dispatches_conversation_created
  ON public.ai_reply_dispatches(conversation_id, created_at DESC);

-- Anota un mensaje que no llegó a empezar. Nunca pisa uno en curso o terminado.
CREATE OR REPLACE FUNCTION public.record_ai_reply_skip(
  p_account uuid, p_conversation uuid, p_kind text, p_source text,
  p_activity timestamptz, p_outcome text, p_reason text DEFAULT NULL, p_error_code text DEFAULT NULL
) RETURNS void LANGUAGE sql SET search_path = '' AS $$
  INSERT INTO public.ai_reply_dispatches AS d
    (account_id, conversation_id, source_kind, source_id, activity_at, claimed, outcome, reason, error_code, finished_at)
  SELECT c.account_id, c.id, p_kind, p_source, least(p_activity, now()), false, p_outcome, p_reason, p_error_code, now()
  FROM public.conversations c WHERE c.id = p_conversation AND c.account_id = p_account
  ON CONFLICT (account_id, conversation_id, source_kind, source_id) DO UPDATE
    SET outcome = excluded.outcome, reason = excluded.reason, error_code = excluded.error_code,
        finished_at = excluded.finished_at
    WHERE NOT d.claimed;
$$;

-- ------------------------------------------------------------
-- 2 y 4. Empezar y reservar
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.begin_ai_reply(
  p_account uuid, p_conversation uuid, p_contact uuid, p_kind text,
  p_source text, p_activity timestamptz
) RETURNS TABLE(dispatch_id uuid, decision text, reply_count integer)
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  c public.conversations%ROWTYPE;
  cfg public.ai_configs%ROWTYPE;
  job_id uuid;
  renew boolean;
  activity timestamptz := least(p_activity, now());
  skip text;
BEGIN
  SELECT * INTO c FROM public.conversations
    WHERE id = p_conversation AND account_id = p_account AND contact_id = p_contact FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT * INTO cfg FROM public.ai_configs
    WHERE account_id = p_account AND is_active AND auto_reply_enabled;
  skip := CASE
    WHEN cfg.account_id IS NULL THEN 'ai_off'
    WHEN c.assigned_agent_id IS NOT NULL THEN 'assigned'
    WHEN NOT EXISTS (SELECT 1 FROM public.contacts WHERE id = p_contact AND account_id = p_account)
      THEN 'contact_unavailable'
    WHEN c.ai_last_inbound_at > activity THEN 'outdated'
    WHEN activity < now() - interval '24 hours' THEN 'too_old'
  END;
  IF skip IS NOT NULL THEN
    PERFORM public.record_ai_reply_skip(p_account, p_conversation, p_kind, p_source, activity, skip);
    RETURN;
  END IF;
  renew := c.ai_last_inbound_at IS NOT NULL
    AND c.ai_last_inbound_at <= activity - make_interval(hours => cfg.auto_reply_reset_hours);

  -- A pause without a recorded reason is protected too.
  IF c.ai_autoreply_disabled AND (
    c.ai_pause_reason = 'commercial_closed'
    OR (c.ai_pause_reason = 'inactive' AND (p_kind = 'missed_call' OR cfg.auto_reply_resume_idle))
    OR (c.ai_pause_reason = 'reply_limit' AND (renew OR cfg.auto_reply_unlimited))
    -- El proveedor suele volver en minutos. El mismo plazo está en src/lib/ai/status.ts.
    OR (c.ai_pause_reason = 'technical' AND cfg.auto_reply_resume_idle
        AND (renew OR c.ai_paused_at <= now() - interval '15 minutes'))
  ) IS NOT TRUE THEN
    -- Trickle traffic during a quota pause restarts the inactivity timer.
    IF c.ai_pause_reason = 'reply_limit' THEN
      UPDATE public.conversations SET ai_last_inbound_at = activity WHERE id = c.id;
    END IF;
    PERFORM public.record_ai_reply_skip(p_account, p_conversation, p_kind, p_source, activity,
      'paused', coalesce(c.ai_pause_reason, 'legacy'));
    RETURN;
  END IF;

  INSERT INTO public.ai_reply_dispatches AS d (account_id, conversation_id, source_kind, source_id, activity_at)
    VALUES (p_account, p_conversation, p_kind, p_source, activity)
    ON CONFLICT (account_id, conversation_id, source_kind, source_id) DO UPDATE
      SET claimed = true, activity_at = excluded.activity_at, created_at = now(),
          outcome = NULL, reason = NULL, error_code = NULL, finished_at = NULL
      WHERE NOT d.claimed
    RETURNING d.id INTO job_id;
  IF job_id IS NULL THEN RETURN; END IF;
  IF renew THEN c.ai_reply_count := 0; END IF;

  UPDATE public.conversations SET
    ai_dispatch_id = job_id,
    ai_last_inbound_at = activity,
    ai_reply_count = c.ai_reply_count,
    ai_autoreply_disabled = false,
    ai_pause_reason = NULL,
    ai_handoff_summary = CASE WHEN c.ai_autoreply_disabled THEN NULL ELSE c.ai_handoff_summary END,
    status = CASE WHEN c.status = 'closed' THEN 'open' ELSE c.status END
    WHERE id = c.id;

  RETURN QUERY SELECT job_id,
    CASE WHEN NOT cfg.auto_reply_unlimited AND c.ai_reply_count >= cfg.auto_reply_max_per_conversation
      THEN 'limit' ELSE 'reply' END,
    c.ai_reply_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.reserve_ai_reply(
  p_account uuid, p_conversation uuid, p_dispatch uuid, p_transfer boolean
) RETURNS boolean LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  c public.conversations%ROWTYPE;
  cfg public.ai_configs%ROWTYPE;
  denied text;
BEGIN
  SELECT * INTO c FROM public.conversations
    WHERE id = p_conversation AND account_id = p_account FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT * INTO cfg FROM public.ai_configs WHERE account_id = p_account AND is_active AND auto_reply_enabled;
  denied := CASE
    WHEN c.assigned_agent_id IS NOT NULL THEN 'assigned'
    WHEN c.ai_autoreply_disabled THEN 'paused'
    -- La hora de Meta viene en segundos: un mensaje del equipo cuenta desde el
    -- segundo siguiente al del cliente, o desde que empezó esta respuesta. Los
    -- envíos de la API pública no llevan autor y no cuentan como persona. Sin
    -- turno asignado, alguien lo retiró: está contestando ahora mismo.
    WHEN c.ai_dispatch_id IS NULL OR EXISTS (
      SELECT 1 FROM public.ai_reply_dispatches d
      JOIN public.messages m ON m.conversation_id = d.conversation_id
      WHERE d.id = p_dispatch AND d.conversation_id = c.id
        AND m.sender_type = 'agent' AND m.sender_id IS NOT NULL AND m.status <> 'failed'
        AND m.created_at >= least(d.created_at, d.activity_at + interval '1 second')
    ) THEN 'human_replied'
    WHEN c.ai_dispatch_id IS DISTINCT FROM p_dispatch THEN 'superseded'
    WHEN cfg.account_id IS NULL THEN 'ai_off'
    WHEN NOT p_transfer AND NOT cfg.auto_reply_unlimited
      AND c.ai_reply_count >= cfg.auto_reply_max_per_conversation THEN 'reply_limit'
  END;
  IF denied IS NOT NULL THEN
    UPDATE public.ai_reply_dispatches
      SET outcome = denied, finished_at = now(),
          reason = CASE WHEN denied = 'paused' THEN coalesce(c.ai_pause_reason, 'legacy') END
      WHERE id = p_dispatch AND conversation_id = p_conversation AND account_id = p_account AND NOT send_reserved;
    RETURN false;
  END IF;
  UPDATE public.ai_reply_dispatches SET send_reserved = true
    WHERE id = p_dispatch AND conversation_id = p_conversation AND account_id = p_account AND NOT send_reserved;
  IF NOT FOUND THEN RETURN false; END IF;
  IF NOT p_transfer THEN
    UPDATE public.conversations SET ai_reply_count = least(c.ai_reply_count::bigint + 1, 2147483647)
      WHERE id = c.id;
  END IF;
  RETURN true;
END;
$$;

-- ------------------------------------------------------------
-- 3. Petición de persona, reclamo o consulta médica
-- ------------------------------------------------------------
-- Pausa el chat y avisa en la misma transacción: un mensaje posterior del
-- cliente ya no puede anular la petición. `notice` es false si una persona
-- contestó antes y el aviso al cliente sobra.
CREATE OR REPLACE FUNCTION public.transfer_ai_request(
  p_account uuid, p_conversation uuid, p_contact uuid, p_source text, p_activity timestamptz,
  p_reason text, p_summary text, p_target uuid
) RETURNS TABLE(dispatch_id uuid, notice boolean, recipients uuid[])
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  last_inbound timestamptz;
  job uuid;
  send_notice boolean;
  notified uuid[];
BEGIN
  SELECT c.ai_last_inbound_at INTO last_inbound FROM public.conversations c
    WHERE c.id = p_conversation AND c.account_id = p_account FOR UPDATE;
  -- Entregado tarde: vale igual que si fuera el último mensaje del cliente.
  SELECT b.dispatch_id INTO job FROM public.begin_ai_reply(
    p_account, p_conversation, p_contact, 'message', p_source, greatest(p_activity, last_inbound)) b;
  IF job IS NULL THEN RETURN; END IF;
  send_notice := public.reserve_ai_reply(p_account, p_conversation, job, true);
  notified := ARRAY(SELECT public.finish_ai_handoff(p_account, p_conversation, job, p_reason, p_summary, p_target));
  UPDATE public.ai_reply_dispatches SET send_reserved = true, outcome = 'transferred', reason = p_reason, finished_at = now()
    WHERE id = job;
  RETURN QUERY SELECT job, send_notice, notified;
END;
$$;

-- ------------------------------------------------------------
-- 5. Transferencia de un flujo
-- ------------------------------------------------------------
-- Devuelve a quién avisar por push. Con un destinatario nuevo, la notificación
-- de la aplicación la crea el disparador de asignación.
CREATE OR REPLACE FUNCTION public.transfer_flow_conversation(
  p_account uuid, p_conversation uuid, p_target uuid, p_summary text
) RETURNS SETOF uuid LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  c public.conversations%ROWTYPE;
  team uuid[];
BEGIN
  SELECT * INTO c FROM public.conversations WHERE id = p_conversation AND account_id = p_account FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  team := ARRAY(SELECT p.user_id FROM public.profiles p WHERE p.account_id = p_account
    AND p.account_role::text IN ('agent','supervisor','admin','owner'));
  IF NOT (p_target = ANY (team)) THEN p_target := NULL; END IF;

  UPDATE public.conversations SET
    status = 'pending',
    updated_at = now(),
    assigned_agent_id = coalesce(p_target, c.assigned_agent_id),
    ai_dispatch_id = NULL,
    ai_autoreply_disabled = true,
    -- Un reclamo o una pausa puesta a mano conserva su motivo.
    ai_pause_reason = CASE WHEN c.ai_autoreply_disabled
        AND c.ai_pause_reason IN ('medical', 'complaint', 'human_requested', 'manual')
      THEN c.ai_pause_reason ELSE 'needs_human' END,
    ai_handoff_summary = coalesce(nullif(btrim(p_summary), ''),
      CASE WHEN c.ai_autoreply_disabled THEN c.ai_handoff_summary END)
    WHERE id = c.id;

  IF p_target IS NOT NULL AND p_target IS DISTINCT FROM c.assigned_agent_id THEN
    RETURN NEXT p_target;
    RETURN;
  END IF;
  IF c.assigned_agent_id IS NOT NULL THEN team := ARRAY[c.assigned_agent_id]; END IF;
  INSERT INTO public.notifications(account_id, user_id, type, conversation_id, contact_id, title, body)
    SELECT p_account, member, 'ai_handoff', c.id, c.contact_id,
      'Conversación pendiente de atención', 'Revisa el motivo de la transferencia en la bandeja.'
      FROM unnest(team) AS member;
  RETURN QUERY SELECT unnest(team);
END;
$$;

REVOKE EXECUTE ON FUNCTION
  public.record_ai_reply_skip(uuid, uuid, text, text, timestamptz, text, text, text),
  public.begin_ai_reply(uuid, uuid, uuid, text, text, timestamptz),
  public.reserve_ai_reply(uuid, uuid, uuid, boolean),
  public.transfer_ai_request(uuid, uuid, uuid, text, timestamptz, text, text, uuid),
  public.transfer_flow_conversation(uuid, uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION
  public.record_ai_reply_skip(uuid, uuid, text, text, timestamptz, text, text, text),
  public.begin_ai_reply(uuid, uuid, uuid, text, text, timestamptz),
  public.reserve_ai_reply(uuid, uuid, uuid, boolean),
  public.transfer_ai_request(uuid, uuid, uuid, text, timestamptz, text, text, uuid),
  public.transfer_flow_conversation(uuid, uuid, uuid, text) TO service_role;

-- ------------------------------------------------------------
-- 6. Base de conocimiento
-- ------------------------------------------------------------
-- Sin tildes y con «-ciones» en singular: el reductor español solo une
-- «devolución» con «devoluciones» cuando la tilde está puesta, y en WhatsApp
-- casi nunca lo está. Sin extensiones, para no depender de su esquema.
CREATE OR REPLACE FUNCTION public.ai_search_text(p_text text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = '' AS $$
  SELECT regexp_replace(
    normalize(regexp_replace(normalize(lower(p_text), NFD), '[̀-ͯ]', '', 'g'), NFC),
    'ciones\M', 'cion', 'g');
$$;
GRANT EXECUTE ON FUNCTION public.ai_search_text(text) TO authenticated, service_role;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_attrdef d
    JOIN pg_attribute a ON a.attrelid = d.adrelid AND a.attnum = d.adnum
    WHERE d.adrelid = 'public.ai_knowledge_chunks'::regclass AND a.attname = 'fts'
      AND pg_get_expr(d.adbin, d.adrelid) LIKE '%ai_search_text%'
  ) THEN
    ALTER TABLE public.ai_knowledge_chunks DROP COLUMN IF EXISTS fts;
    ALTER TABLE public.ai_knowledge_chunks ADD COLUMN fts tsvector
      GENERATED ALWAYS AS (to_tsvector('pg_catalog.spanish'::regconfig, public.ai_search_text(content))) STORED;
  END IF;
END
$$;
CREATE INDEX IF NOT EXISTS ai_knowledge_chunks_fts_idx ON public.ai_knowledge_chunks USING gin (fts);

CREATE OR REPLACE FUNCTION public.match_ai_knowledge_fts(
  p_account_id uuid, p_query text, p_match_count integer
) RETURNS TABLE (id uuid, content text, rank real)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT c.id, c.content, ts_rank(c.fts, q.query) AS rank
  FROM public.ai_knowledge_chunks c,
    plainto_tsquery('pg_catalog.spanish'::regconfig, public.ai_search_text(p_query)) AS q(query)
  WHERE c.account_id = p_account_id AND c.fts @@ q.query
  ORDER BY rank DESC, c.id
  LIMIT greatest(p_match_count, 0);
$$;
REVOKE ALL ON FUNCTION public.match_ai_knowledge_fts(uuid, text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.match_ai_knowledge_fts(uuid, text, integer) TO authenticated, service_role;

-- Sustituye los fragmentos de un documento de una vez: si algo falla, quedan
-- los anteriores. Con los permisos de quien llama.
CREATE OR REPLACE FUNCTION public.replace_ai_knowledge_chunks(
  p_account uuid, p_document uuid, p_chunks jsonb
) RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, extensions, pg_temp AS $$
BEGIN
  PERFORM 1 FROM public.ai_knowledge_documents WHERE id = p_document AND account_id = p_account FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Knowledge document not found' USING ERRCODE = 'P0002'; END IF;
  DELETE FROM public.ai_knowledge_chunks WHERE document_id = p_document AND account_id = p_account;
  INSERT INTO public.ai_knowledge_chunks(document_id, account_id, chunk_index, content, embedding)
    SELECT p_document, p_account, t.position - 1, t.item->>'content', (t.item->>'embedding')::vector(1536)
    FROM jsonb_array_elements(p_chunks) WITH ORDINALITY AS t(item, position);
END;
$$;
REVOKE ALL ON FUNCTION public.replace_ai_knowledge_chunks(uuid, uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.replace_ai_knowledge_chunks(uuid, uuid, jsonb) TO authenticated, service_role;

-- Fragmentos sin vector en empresas con clave: un límite temporal del proveedor
-- o documentos anteriores a la clave. Tras 8 intentos espera a «Reindexar».
ALTER TABLE public.ai_knowledge_chunks
  ADD COLUMN IF NOT EXISTS embedding_attempts smallint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS embedding_retry_at timestamptz;
CREATE INDEX IF NOT EXISTS ai_knowledge_chunks_missing_embedding
  ON public.ai_knowledge_chunks(account_id) WHERE embedding IS NULL;

CREATE OR REPLACE FUNCTION public.claim_ai_embedding_backlog(p_limit integer)
RETURNS TABLE(account_id uuid, id uuid, content text)
LANGUAGE sql SET search_path = '' AS $$
  WITH due AS MATERIALIZED (
    SELECT k.id, k.account_id, k.embedding_retry_at
    FROM public.ai_knowledge_chunks k
    JOIN public.ai_configs a ON a.account_id = k.account_id
    WHERE k.embedding IS NULL AND k.embedding_attempts < 8
      AND (k.embedding_retry_at IS NULL OR k.embedding_retry_at <= now())
      AND a.is_active AND a.embeddings_api_key IS NOT NULL
  ), turn AS (
    SELECT d.account_id FROM due d ORDER BY d.embedding_retry_at NULLS FIRST, d.account_id LIMIT 1
  ), batch AS (
    SELECT k.id FROM public.ai_knowledge_chunks k
    WHERE k.id IN (SELECT d.id FROM due d JOIN turn USING (account_id))
    ORDER BY k.id LIMIT greatest(1, least(p_limit, 96))
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.ai_knowledge_chunks k
  SET embedding_attempts = k.embedding_attempts + 1,
      embedding_retry_at = now() + least(interval '5 minutes' * power(2, k.embedding_attempts), interval '1 day')
  FROM batch WHERE k.id = batch.id
  RETURNING k.account_id, k.id, k.content;
$$;

CREATE OR REPLACE FUNCTION public.save_ai_embeddings(p_account uuid, p_rows jsonb)
RETURNS void LANGUAGE sql SET search_path = public, extensions, pg_temp AS $$
  UPDATE public.ai_knowledge_chunks k SET embedding = (r.item->>'embedding')::vector(1536)
  FROM jsonb_array_elements(p_rows) AS r(item)
  WHERE k.id = (r.item->>'id')::uuid AND k.account_id = p_account AND k.embedding IS NULL;
$$;
REVOKE ALL ON FUNCTION public.claim_ai_embedding_backlog(integer), public.save_ai_embeddings(uuid, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_ai_embedding_backlog(integer), public.save_ai_embeddings(uuid, jsonb)
  TO service_role;

-- ------------------------------------------------------------
-- 7. Autorización de transcripciones
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.record_call_transcription_consent(
  p_account uuid, p_contact uuid, p_actor uuid, p_granted boolean,
  p_source text, p_reference text, p_purpose text, p_valid_until timestamptz
) RETURNS uuid LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE new_id uuid;
BEGIN
  PERFORM 1 FROM public.contacts WHERE id = p_contact AND account_id = p_account FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  INSERT INTO public.call_transcription_consents
    (account_id, contact_id, recorded_by, granted, evidence_source, evidence_reference, purpose, valid_until)
  VALUES (p_account, p_contact, p_actor, p_granted, p_source, p_reference, p_purpose, p_valid_until)
  RETURNING id INTO new_id;

  IF NOT p_granted THEN
    -- Also when the call just ended and Meta has not delivered the text yet.
    -- Text already received is kept; only its pending summary is cancelled.
    UPDATE public.call_transcripts t SET
      state = CASE WHEN t.state = 'processing' THEN 'unavailable' ELSE t.state END,
      summary_state = 'idle', media_id = NULL, media_digest = NULL
    FROM public.call_sessions s
    WHERE s.id = t.call_session_id AND s.account_id = p_account AND s.contact_id = p_contact
      AND (t.state = 'processing' OR t.summary_state = 'pending');
  END IF;
  RETURN new_id;
END
$$;
REVOKE EXECUTE ON FUNCTION
  public.record_call_transcription_consent(uuid,uuid,uuid,boolean,text,text,text,timestamptz)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION
  public.record_call_transcription_consent(uuid,uuid,uuid,boolean,text,text,text,timestamptz)
  TO service_role;

-- ------------------------------------------------------------
-- 8. Resúmenes
-- ------------------------------------------------------------
-- Cuántos mensajes cubre la nota y cuántas veces se amplió sin releer todo.
ALTER TABLE public.ai_conversation_summaries
  ADD COLUMN IF NOT EXISTS covered_messages integer,
  ADD COLUMN IF NOT EXISTS extensions_since_rebuild integer NOT NULL DEFAULT 0;

-- Como `claim_ai_summary_job`, pero empieza por las empresas menos atendidas en
-- esta pasada. `p_served` lleva una entrada por trabajo ya tomado.
CREATE OR REPLACE FUNCTION public.claim_next_ai_summary_job(p_served uuid[])
RETURNS TABLE (
  conversation_id uuid, account_id uuid, request_version bigint, lease_token uuid, attempts integer
)
LANGUAGE sql SET search_path = '' AS $$
  WITH due AS (
    SELECT j.conversation_id, c.account_id
    FROM public.ai_summary_jobs j
    JOIN public.conversations c ON c.id = j.conversation_id
    WHERE j.available_at <= now() AND (j.lease_until IS NULL OR j.lease_until <= now())
    ORDER BY coalesce(cardinality(array_positions(p_served, c.account_id)), 0), j.available_at, j.conversation_id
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
$$;
REVOKE ALL ON FUNCTION public.claim_next_ai_summary_job(uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_next_ai_summary_job(uuid[]) TO service_role;

INSERT INTO public.schema_release (version, bundle)
VALUES ('076', 'supabase/migrations/076_predictable_ai.sql')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';
