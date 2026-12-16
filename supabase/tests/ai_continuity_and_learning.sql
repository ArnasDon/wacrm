-- Run with psql -v ON_ERROR_STOP=1 against a migrated development database.
BEGIN;

INSERT INTO auth.users (id,email,email_confirmed_at) VALUES
  ('d5000000-0000-4000-8000-000000000001','ai-test-a@example.invalid',now()),
  ('d5000000-0000-4000-8000-000000000002','ai-test-b@example.invalid',now());

DO $$
DECLARE
  a public.accounts%ROWTYPE;
  b public.accounts%ROWTYPE;
  owner_a uuid := 'd5000000-0000-4000-8000-000000000001';
  owner_b uuid := 'd5000000-0000-4000-8000-000000000002';
  contact_a uuid := 'd5000000-0000-4000-8000-000000000101';
  contact_b uuid := 'd5000000-0000-4000-8000-000000000102';
  thread uuid := 'd5000000-0000-4000-8000-000000000201';
  proposal uuid;
  early record;
  recent record;
  capped record;
  renewed record;
BEGIN
  SELECT * INTO a FROM public.accounts WHERE owner_user_id = owner_a;
  SELECT * INTO b FROM public.accounts WHERE owner_user_id = owner_b;
  PERFORM set_config('ai_test.a', a.id::text, true);
  PERFORM set_config('ai_test.b', b.id::text, true);
  INSERT INTO public.ai_configs(account_id, provider, model, api_key, is_active, auto_reply_enabled)
    VALUES (a.id,'openai','fixture','fixture',true,true);
  INSERT INTO public.contacts(id, account_id, user_id, phone, name) VALUES
    (contact_a, a.id, owner_a, '+15550000001', 'Fixture'),
    (contact_b, b.id, owner_b, '+15550000001', 'Fixture');
  INSERT INTO public.conversations(id, account_id, user_id, contact_id) VALUES (thread, a.id, owner_a, contact_a);
  INSERT INTO public.messages(conversation_id, sender_type, content_text)
    VALUES (thread,'customer','Cinco unidades'), (thread,'bot','Solicitud recibida.');
  UPDATE public.conversations SET status = 'closed' WHERE id = thread;
  IF (SELECT ai_pause_reason FROM public.conversations WHERE id = thread) <> 'commercial_closed' THEN
    RAISE EXCEPTION 'Expected recorded commercial close';
  END IF;

  INSERT INTO public.messages(conversation_id, sender_type, content_text)
    VALUES (thread,'customer','Cambiar a siete unidades');
  SELECT * INTO early FROM public.begin_ai_reply(a.id, thread, contact_a, 'message', 'correction-1', now());
  SELECT * INTO recent FROM public.begin_ai_reply(a.id, thread, contact_a, 'message', 'correction-2', now());
  IF early.dispatch_id IS NULL OR recent.dispatch_id IS NULL
     OR (SELECT status FROM public.conversations WHERE id = thread) <> 'open'
     OR (SELECT count(*) FROM public.messages WHERE conversation_id = thread) <> 3
     OR EXISTS (SELECT 1 FROM public.deals WHERE conversation_id = thread)
     OR EXISTS (SELECT 1 FROM public.contact_tasks WHERE contact_id = contact_a) THEN
    RAISE EXCEPTION 'Commercial continuation must preserve history and keep CRM follow-up manual';
  END IF;
  IF public.reserve_ai_reply(a.id, thread, early.dispatch_id, false)
     OR EXISTS (SELECT 1 FROM public.begin_ai_reply(a.id, thread, contact_a, 'message', 'correction-2', now()))
     OR NOT public.reserve_ai_reply(a.id, thread, recent.dispatch_id, false)
     OR public.reserve_ai_reply(a.id, thread, recent.dispatch_id, false)
     OR EXISTS (SELECT 1 FROM public.begin_ai_reply(b.id, thread, contact_a, 'message', 'other-tenant', now())) THEN
    RAISE EXCEPTION 'Claims must invalidate stale turns, enforce tenancy, and deduplicate';
  END IF;

  UPDATE public.conversations SET ai_reply_count = 49 WHERE id = thread;
  SELECT * INTO recent FROM public.begin_ai_reply(a.id, thread, contact_a, 'message', 'reply-50', now());
  IF recent.decision <> 'reply' OR NOT public.reserve_ai_reply(a.id, thread, recent.dispatch_id, false) THEN
    RAISE EXCEPTION 'The 50th reply must be allowed';
  END IF;
  SELECT * INTO capped FROM public.begin_ai_reply(a.id, thread, contact_a, 'message', 'reply-51', now());
  IF capped.decision <> 'limit' OR public.reserve_ai_reply(a.id, thread, capped.dispatch_id, false)
     OR NOT public.reserve_ai_reply(a.id, thread, capped.dispatch_id, true) THEN
    RAISE EXCEPTION 'The cap must block reply 51 and permit one transfer notice';
  END IF;
  PERFORM public.finish_ai_handoff(a.id, thread, capped.dispatch_id, 'reply_limit', 'Límite', NULL);
  IF NOT EXISTS (SELECT 1 FROM public.notifications WHERE account_id = a.id AND conversation_id = thread
    AND type = 'ai_handoff') THEN RAISE EXCEPTION 'The unassigned queue must receive a notification'; END IF;
  UPDATE public.conversations SET ai_last_inbound_at = now() - interval '24 hours 1 second' WHERE id = thread;
  SELECT * INTO renewed FROM public.begin_ai_reply(a.id, thread, contact_a, 'message', 'renew', now());
  IF renewed.dispatch_id IS NULL OR renewed.reply_count <> 0 OR renewed.decision <> 'reply' THEN
    RAISE EXCEPTION 'Inactivity must renew the reply allowance';
  END IF;
  PERFORM public.finish_ai_handoff(a.id, thread, renewed.dispatch_id, 'medical', 'Consulta médica', NULL);
  UPDATE public.conversations SET ai_last_inbound_at = now() - interval '2 days' WHERE id = thread;
  IF EXISTS (SELECT 1 FROM public.begin_ai_reply(a.id, thread, contact_a, 'message', 'medical-followup', now()))
    OR EXISTS (SELECT 1 FROM public.begin_ai_reply(a.id, thread, contact_a, 'missed_call', 'call-followup', now())) THEN
    RAISE EXCEPTION 'Medical pause must survive inactivity and missed calls';
  END IF;

  -- A pause that arrives without a reason is protected as well.
  DECLARE unexplained uuid;
  BEGIN
    INSERT INTO public.contacts(account_id, user_id, phone) VALUES (b.id, owner_b, '+15550000009') RETURNING id INTO unexplained;
    INSERT INTO public.ai_configs(account_id, provider, model, api_key, is_active, auto_reply_enabled)
      VALUES (b.id, 'openai', 'fixture', 'fixture', true, true);
    INSERT INTO public.conversations(id, account_id, user_id, contact_id, ai_autoreply_disabled)
      VALUES ('d5000000-0000-4000-8000-000000000209', b.id, owner_b, unexplained, true);
    IF EXISTS (SELECT 1 FROM public.begin_ai_reply(b.id, 'd5000000-0000-4000-8000-000000000209', unexplained, 'message', 'unexplained', now())) THEN
      RAISE EXCEPTION 'A pause without a reason must be protected';
    END IF;
  END;

  PERFORM public.remember_ai_contact(a.id, contact_a, 'fixture-1', '{"product":"Crema solar"}', now());
  PERFORM public.remember_ai_contact(b.id, contact_b, 'fixture-2', '{"product":"Protector mineral"}', now());
  UPDATE public.ai_contact_memory SET value = NULL, source = 'manual' WHERE account_id = a.id AND contact_id = contact_a;
  PERFORM public.remember_ai_contact(a.id, contact_a, 'fixture-3', '{"product":"Crema solar"}', now());
  IF EXISTS (SELECT 1 FROM public.ai_contact_memory WHERE account_id = a.id AND value IS NOT NULL) THEN
    RAISE EXCEPTION 'Deleted facts must remain unavailable to automatic extraction';
  END IF;
  INSERT INTO public.ai_contact_memory(account_id, contact_id, kind, value, source, expires_at)
    VALUES (a.id, contact_a, 'name', 'Nombre temporal', 'manual', now() - interval '1 day');
  PERFORM public.prune_expired_ai_memory();
  IF EXISTS (SELECT 1 FROM public.ai_contact_memory WHERE account_id = a.id AND kind = 'name')
    OR NOT EXISTS (SELECT 1 FROM public.ai_contact_memory WHERE account_id = b.id AND contact_id = contact_b AND value = 'Protector mineral') THEN
    RAISE EXCEPTION 'Purge expired memory without affecting a separate account';
  END IF;

  INSERT INTO public.ai_learning_proposals(account_id, conversation_id, source, title, content, proposed_by)
    VALUES(a.id, thread, 'agent','Ayuda','Envío requiere revisión humana.',owner_a) RETURNING id INTO proposal;
  IF EXISTS (SELECT 1 FROM public.ai_knowledge_chunks WHERE account_id = a.id) THEN
    RAISE EXCEPTION 'A pending proposal must never enter live knowledge';
  END IF;
  IF public.review_ai_learning(b.id, proposal, owner_b, true, 'Ayuda','Revisión humana.')
    OR NOT public.review_ai_learning(a.id, proposal, owner_a, true, 'Ayuda','Revisión humana.')
    OR public.review_ai_learning(a.id, proposal, owner_a, true, 'Ayuda','Revisión humana.') THEN
    RAISE EXCEPTION 'Only the original tenant can approve a proposal once';
  END IF;
  IF (SELECT count(*) FROM public.ai_knowledge_chunks WHERE account_id = a.id AND content = 'Revisión humana.') <> 1
     OR EXISTS (SELECT 1 FROM public.ai_knowledge_chunks WHERE account_id = b.id) THEN
    RAISE EXCEPTION 'Only the reviewed version should enter the original account knowledge';
  END IF;
  INSERT INTO public.ai_learning_proposals(account_id, conversation_id, source, title, content, proposed_by)
    VALUES(a.id, thread, 'agent','Borrador','Propuesta por rechazar.',owner_a) RETURNING id INTO proposal;
  IF NOT public.review_ai_learning(a.id, proposal, owner_a, false, '', '')
    OR EXISTS (SELECT 1 FROM public.ai_knowledge_chunks WHERE account_id = a.id AND content = 'Propuesta por rechazar.') THEN
    RAISE EXCEPTION 'A rejected proposal must never enter active knowledge';
  END IF;
END;
$$;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','d5000000-0000-4000-8000-000000000001',true);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.ai_contact_memory) THEN
    RAISE EXCEPTION 'RLS must hide tombstones, expired facts, and the same person in another workspace';
  END IF;
  BEGIN
    PERFORM api_key FROM public.ai_configs;
    RAISE EXCEPTION 'Encrypted provider credentials must not be available over client SQL';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END;
$$;
ROLLBACK;
