-- Datos ficticios con la forma que tiene una base en la 058.
-- SOLO para bases desechables (lo usa prove-wacrm-next.sh).
--
-- Empresa A = a0..., empresa B = b0... Cada una con owner, admin, agent y
-- viewer (sufijos 1..4), y el mismo telefono de cliente en ambas.
BEGIN;

INSERT INTO auth.users (instance_id, id, aud, role, email, email_confirmed_at, created_at, updated_at)
SELECT '00000000-0000-0000-0000-000000000000', (c || '0000000-0000-4000-8000-00000000000' || n)::uuid,
       'authenticated', 'authenticated', r || '-' || c || '@example.invalid', now(), now(), now()
FROM unnest(ARRAY['a','b']) c,
     (VALUES (1,'owner'),(2,'admin'),(3,'agent'),(4,'viewer'),(5,'agent2')) v(n, r);

-- handle_new_user() da una cuenta propia a cada alta: mover al equipo.
UPDATE public.profiles p
SET account_id = o.account_id,
    account_role = (CASE right(p.user_id::text, 1)
      WHEN '2' THEN 'admin' WHEN '4' THEN 'viewer' ELSE 'agent' END)::public.account_role_enum
FROM public.profiles o
WHERE o.user_id = (left(p.user_id::text, 1) || '0000000-0000-4000-8000-000000000001')::uuid
  AND right(p.user_id::text, 1) <> '1';
DELETE FROM public.accounts a WHERE NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.account_id = a.id);
UPDATE public.accounts SET name = 'Empresa ' || upper(left(owner_user_id::text, 1));

CREATE TEMP TABLE co ON COMMIT DROP AS
  SELECT left(owner_user_id::text, 1) AS k, id AS account_id, owner_user_id AS owner_id FROM public.accounts;

INSERT INTO public.whatsapp_config (account_id, user_id, phone_number_id, access_token, status, webhook_token)
SELECT account_id, owner_id, '80000000000000' || CASE k WHEN 'a' THEN 1 ELSE 2 END, 'cifrado-ficticio', 'connected', 'hook-' || k FROM co;

-- Topes elegidos por cada empresa: no pueden cambiar al subir el DEFAULT a 50.
INSERT INTO public.ai_configs (account_id, created_by, provider, model, api_key, is_active, auto_reply_enabled, auto_reply_max_per_conversation)
SELECT account_id, owner_id, 'openai', 'modelo-ficticio', 'cifrado-ficticio', true, true, CASE k WHEN 'a' THEN 7 ELSE 3 END FROM co;
INSERT INTO public.ai_knowledge_documents (account_id, created_by, title, content)
SELECT account_id, owner_id, 'Horario', 'Lunes a viernes' FROM co;
INSERT INTO public.ad_accounts (account_id, platform, external_id, name, access_token_encrypted, created_by)
SELECT account_id, 'meta', 'act_' || k, 'Anuncios', 'cifrado-ficticio', owner_id FROM co;
INSERT INTO public.account_invitations (account_id, token_hash, role, created_by_user_id, expires_at)
SELECT account_id, 'hash-' || k, 'agent', owner_id, now() + interval '3 days' FROM co;
-- De antes de la 047, cuando un admin podia invitar.
INSERT INTO public.account_invitations (account_id, token_hash, role, created_by_user_id, expires_at)
SELECT account_id, 'admin-' || k, 'agent', (k || '0000000-0000-4000-8000-000000000002')::uuid, now() + interval '3 days' FROM co;

INSERT INTO public.contacts (id, account_id, user_id, phone, name)
SELECT (k || '1000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, account_id, owner_id,
       '+1555010' || lpad(n::text, 4, '0'), 'Cliente ' || n FROM co, generate_series(1, 8) n;

-- 1 sana · 2 pausada sin asignar · 3 pausada y asignada · 4 cerrada y pausada
-- 5 cerrada sana · 6 pendiente · 7 pausada con traspaso · 8 tope agotado
INSERT INTO public.conversations (id, account_id, user_id, contact_id, status, assigned_agent_id,
  ai_autoreply_disabled, ai_reply_count, ai_handoff_summary, created_at, updated_at)
SELECT (k || '2000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, account_id, owner_id,
  (k || '1000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid,
  CASE WHEN n IN (4,5) THEN 'closed' WHEN n = 6 THEN 'pending' ELSE 'open' END,
  CASE WHEN n = 3 THEN (k || '0000000-0000-4000-8000-000000000003')::uuid END,
  n IN (2,3,4,7), CASE WHEN n = 8 THEN 7 ELSE n - 1 END,
  CASE WHEN n = 7 THEN 'Resumen de traspaso' END,
  now() - interval '40 days', now() - interval '40 days'
FROM co, generate_series(1, 8) n;

INSERT INTO public.messages (conversation_id, sender_type, sender_id, content_type, content_text, message_id, status, created_at)
SELECT c.id, CASE m % 3 WHEN 0 THEN 'customer' WHEN 1 THEN 'bot' ELSE 'agent' END,
  CASE WHEN m % 3 = 2 THEN c.user_id END, 'text', 'Mensaje ' || m,
  'wamid.' || left(c.id::text, 1) || right(c.id::text, 2) || '.' || m, 'delivered', now() - interval '3 days' + make_interval(mins => m)
FROM public.conversations c, generate_series(1, 12) m WHERE right(c.id::text, 1) <> '8';

-- Llamadas viejas: terminada, perdida, en curso; con su burbuja en el hilo.
INSERT INTO public.call_sessions (id, account_id, conversation_id, contact_id, wa_call_id, offer_sdp, ring_user_ids,
  answered_by, status, end_reason, duration_seconds, created_at, ended_at, expires_at)
SELECT (k || '3000000-0000-4000-8000-00000000000' || n)::uuid, account_id,
  (k || '2000000-0000-4000-8000-000000000001')::uuid, (k || '1000000-0000-4000-8000-000000000001')::uuid,
  'wacid.' || k || n, 'sdp-ficticio', ARRAY[(k || '0000000-0000-4000-8000-000000000003')::uuid, owner_id],
  CASE WHEN n IN (1,3) THEN (k || '0000000-0000-4000-8000-000000000003')::uuid END,
  (ARRAY['ended','ended','ringing'])[n], (ARRAY['accepted','missed',NULL])[n], (ARRAY[42,0,NULL])[n],
  now() - interval '1 day', CASE WHEN n < 3 THEN now() - interval '23 hours' END, now() + interval '1 hour'
FROM co, generate_series(1, 3) n;
INSERT INTO public.messages (conversation_id, sender_type, content_type, call_outcome, call_duration_seconds, message_id, status, created_at)
SELECT conversation_id, 'customer', 'call', end_reason, duration_seconds, wa_call_id, 'delivered', ended_at
FROM public.call_sessions WHERE ended_at IS NOT NULL;

-- Tareas: del agente vencida, del admin futura, completada y de un viewer.
INSERT INTO public.contact_tasks (id, account_id, contact_id, conversation_id, created_by, title, notes, due_at, completed_at)
SELECT (k || '4000000-0000-4000-8000-00000000000' || n)::uuid, account_id,
  (k || '1000000-0000-4000-8000-000000000001')::uuid,
  CASE WHEN n <> 2 THEN (k || '2000000-0000-4000-8000-000000000001')::uuid END,
  (k || '0000000-0000-4000-8000-00000000000' || (ARRAY[3,2,3,4])[n])::uuid, 'Tarea ' || n,
  CASE WHEN n = 1 THEN 'Nota' END,
  CASE WHEN n = 2 THEN now() + interval '5 days' ELSE now() - interval '1 hour' END,
  CASE WHEN n = 3 THEN now() END
FROM co, generate_series(1, 4) n;

INSERT INTO public.notifications (account_id, user_id, type, conversation_id, title, body)
SELECT account_id, (k || '0000000-0000-4000-8000-000000000003')::uuid, t,
  (k || '2000000-0000-4000-8000-000000000003')::uuid, t, 'x'
FROM co, unnest(ARRAY['deal_assigned','task_due']) t;

INSERT INTO public.pipelines (id, account_id, user_id, name)
SELECT (k || '5000000-0000-4000-8000-000000000001')::uuid, account_id, owner_id, 'Ventas' FROM co;
INSERT INTO public.pipeline_stages (id, pipeline_id, name)
SELECT (k || '6000000-0000-4000-8000-000000000001')::uuid, (k || '5000000-0000-4000-8000-000000000001')::uuid, 'Nuevo' FROM co;
INSERT INTO public.deals (account_id, user_id, pipeline_id, stage_id, contact_id, conversation_id, title, value)
SELECT account_id, owner_id, (k || '5000000-0000-4000-8000-000000000001')::uuid, (k || '6000000-0000-4000-8000-000000000001')::uuid,
  (k || '1000000-0000-4000-8000-000000000001')::uuid, (k || '2000000-0000-4000-8000-000000000001')::uuid, 'Trato', 100 FROM co;
COMMIT;
