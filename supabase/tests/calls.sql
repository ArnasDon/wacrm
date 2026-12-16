-- Run with psql -v ON_ERROR_STOP=1 against a migrated development database.
-- Every fixture is rolled back.
BEGIN;

INSERT INTO auth.users (id, email, email_confirmed_at) VALUES
  ('d6000000-0000-4000-8000-000000000001', 'calls-owner-a@example.invalid', now()),
  ('d6000000-0000-4000-8000-000000000002', 'calls-agent-a1@example.invalid', now()),
  ('d6000000-0000-4000-8000-000000000003', 'calls-agent-a2@example.invalid', now()),
  ('d6000000-0000-4000-8000-000000000004', 'calls-owner-b@example.invalid', now()),
  ('d6000000-0000-4000-8000-000000000005', 'calls-viewer-a@example.invalid', now());

DO $$
DECLARE
  a uuid; b uuid;
  owner_a uuid := 'd6000000-0000-4000-8000-000000000001';
  agent_1 uuid := 'd6000000-0000-4000-8000-000000000002';
  agent_2 uuid := 'd6000000-0000-4000-8000-000000000003';
  owner_b uuid := 'd6000000-0000-4000-8000-000000000004';
  viewer uuid := 'd6000000-0000-4000-8000-000000000005';
  contact uuid := 'd6000000-0000-4000-8000-000000000101';
  thread uuid := 'd6000000-0000-4000-8000-000000000201';
  ring uuid; s public.call_sessions; task public.contact_tasks;
  people uuid[]; n integer; at timestamptz;
BEGIN
  SELECT id INTO a FROM public.accounts WHERE owner_user_id = owner_a;
  SELECT id INTO b FROM public.accounts WHERE owner_user_id = owner_b;
  PERFORM set_config('calls_test.a', a::text, true);
  UPDATE public.profiles SET account_id = a, account_role = 'agent' WHERE user_id IN (agent_1, agent_2);
  UPDATE public.profiles SET account_id = a, account_role = 'viewer' WHERE user_id = viewer;
  INSERT INTO public.whatsapp_config (account_id, user_id, phone_number_id, access_token, status, webhook_token) VALUES
    (a, owner_a, '910000000000001', 'fixture', 'connected', 'calls-fixture-a'),
    (b, owner_b, '910000000000002', 'fixture', 'connected', 'calls-fixture-b');
  INSERT INTO public.contacts (id, account_id, user_id, phone) VALUES (contact, a, owner_a, '+15550600001');
  INSERT INTO public.conversations (id, account_id, user_id, contact_id, assigned_agent_id)
    VALUES (thread, a, owner_a, contact, agent_1);

  -- 1. COMPLETED without a duration is an unanswered call, and without the
  -- pilot setting it produces history but no task.
  INSERT INTO public.call_sessions (account_id, phone_number_id, conversation_id, contact_id, wa_call_id, offer_sdp, ring_user_ids)
    VALUES (a, '910000000000001', thread, contact, 'calls-0', 'v=0', ARRAY[agent_1]);
  PERFORM public.finish_whatsapp_call(a, '910000000000001', 'calls-0', thread, contact, 0, now(), 'completed');
  SELECT * INTO s FROM public.call_sessions WHERE wa_call_id = 'calls-0';
  IF s.outcome <> 'missed' OR EXISTS (SELECT 1 FROM public.contact_tasks WHERE call_session_id = s.id) THEN
    RAISE EXCEPTION 'An unanswered COMPLETED call must be missed, and the pilot must be opt-in';
  END IF;

  INSERT INTO public.call_workspace_settings (account_id, phone_number_id, distribution_enabled, timezone, weekdays, work_start, work_end)
    VALUES (a, '910000000000001', true, 'America/Lima', '{1,2,3,4,5}', '09:00', '18:00');

  -- 2. Availability: shift, pause, voluntary work outside the shift, role.
  at := '2026-12-16 15:00:00+00'; -- Wednesday 10:00 in Lima
  SELECT array_agg(x) INTO people FROM public.call_available_agents(a, at) x;
  IF NOT people @> ARRAY[agent_1, agent_2] OR viewer = ANY(people) OR owner_b = ANY(people) THEN
    RAISE EXCEPTION 'Shift availability is wrong: %', people;
  END IF;
  INSERT INTO public.call_agent_schedule (account_id, user_id, pause_until) VALUES (a, agent_1, at + interval '15 minutes');
  IF agent_1 IN (SELECT public.call_available_agents(a, at)) OR agent_1 NOT IN (SELECT public.call_available_agents(a, at + interval '16 minutes')) THEN
    RAISE EXCEPTION 'A pause must remove the agent only while it lasts';
  END IF;
  IF EXISTS (SELECT 1 FROM public.call_available_agents(a, '2026-12-20 15:00:00+00')) THEN
    RAISE EXCEPTION 'Nobody works on Sunday';
  END IF;
  UPDATE public.call_agent_schedule SET pause_until = NULL, available_until = '2026-12-20 17:00:00+00' WHERE user_id = agent_1;
  IF agent_1 NOT IN (SELECT public.call_available_agents(a, '2026-12-20 15:00:00+00')) THEN
    RAISE EXCEPTION 'An agent may go online outside the shift';
  END IF;
  DELETE FROM public.call_agent_schedule WHERE user_id = agent_1;

  -- 3. Working-hours deadline: Friday 17:50 + 30 minutes is Monday 09:20.
  IF public.call_working_deadline(a, NULL, '2026-12-18 22:50:00+00', 30) <> '2026-12-21 14:20:00+00' THEN
    RAISE EXCEPTION 'Deadline must skip closed hours: %', public.call_working_deadline(a, NULL, '2026-12-18 22:50:00+00', 30);
  END IF;

  -- 4. Escalation happens once, only after the priority window, and only
  -- to people who were not ringing yet.
  UPDATE public.call_workspace_settings SET weekdays = '{1,2,3,4,5,6,7}', work_start = '00:00', work_end = '24:00' WHERE account_id = a;
  INSERT INTO public.call_sessions (account_id, phone_number_id, conversation_id, contact_id, wa_call_id, offer_sdp, ring_user_ids, priority_until, expires_at)
    VALUES (a, '910000000000001', thread, contact, 'calls-1', 'v=0', ARRAY[agent_1], now() + interval '15 seconds', now() + interval '60 seconds')
    RETURNING id INTO ring;
  IF public.escalate_whatsapp_call(a, ring) IS NOT NULL THEN RAISE EXCEPTION 'Escalated inside the priority window'; END IF;
  UPDATE public.call_sessions SET priority_until = now() WHERE id = ring;
  IF public.escalate_whatsapp_call(b, ring) IS NOT NULL THEN RAISE EXCEPTION 'Another company escalated the call'; END IF;
  people := public.escalate_whatsapp_call(a, ring);
  IF NOT agent_2 = ANY(people) OR agent_1 = ANY(people) OR public.escalate_whatsapp_call(a, ring) IS NOT NULL THEN
    RAISE EXCEPTION 'Escalation must add the rest of the team exactly once: %', people;
  END IF;

  -- 5. Missed call: one history entry, one task, one notice for the
  -- responsible agent, however many times Meta repeats the event.
  FOR n IN 1..3 LOOP
    PERFORM public.finish_whatsapp_call(a, '910000000000001', 'calls-1', thread, contact, 0, now(), 'completed');
  END LOOP;
  IF (SELECT count(*) FROM public.messages WHERE message_id = 'calls-1') <> 1
    OR (SELECT count(*) FROM public.contact_tasks WHERE call_session_id = ring) <> 1
    OR (SELECT count(*) FROM public.notifications WHERE type = 'missed_call' AND account_id = a) <> 1
    OR (SELECT user_id FROM public.notifications WHERE type = 'missed_call' AND account_id = a) <> agent_1 THEN
    RAISE EXCEPTION 'A repeated missed call must leave a single task and history entry';
  END IF;
  SELECT * INTO task FROM public.contact_tasks WHERE call_session_id = ring;
  IF task.assigned_user_id <> agent_1 OR task.due_at <> now() + interval '30 minutes' OR task.created_by IS NOT NULL THEN
    RAISE EXCEPTION 'The callback belongs to the assigned agent and is due in 30 minutes';
  END IF;

  -- 6. Without an assignee, the task goes to the shared queue.
  UPDATE public.conversations SET assigned_agent_id = NULL WHERE id = thread;
  PERFORM public.finish_whatsapp_call(a, '910000000000001', 'calls-2', thread, contact, 0, now(), 'completed');
  SELECT * INTO s FROM public.call_sessions WHERE wa_call_id = 'calls-2';
  IF s.outcome <> 'missed' THEN RAISE EXCEPTION 'A terminate without connect still counts as missed'; END IF;
  -- A late offer cannot revive it, and other lines or companies cannot end it.
  INSERT INTO public.call_sessions (account_id, phone_number_id, conversation_id, contact_id, wa_call_id, offer_sdp, ring_user_ids)
    VALUES (a, '910000000000001', thread, contact, 'calls-3', 'v=0', ARRAY[agent_1, agent_2]) RETURNING id INTO ring;
  IF public.finish_whatsapp_call(b, '910000000000001', 'calls-3', NULL, NULL, 0, now(), 'completed') IS NOT NULL
    OR public.finish_whatsapp_call(b, '910000000000002', 'calls-3', NULL, NULL, 0, now(), 'completed') IS NOT NULL
    OR (SELECT outcome FROM public.call_sessions WHERE id = ring) IS NOT NULL THEN
    RAISE EXCEPTION 'Another company changed the call';
  END IF;
  PERFORM public.finish_whatsapp_call(a, '910000000000001', 'calls-3', thread, contact, 0, now(), 'completed');
  SELECT * INTO task FROM public.contact_tasks WHERE call_session_id = ring;
  IF task.id IS NULL OR task.assigned_user_id IS NOT NULL
    OR (SELECT count(*) FROM public.notifications WHERE type = 'missed_call' AND account_id = a AND user_id IN (agent_1, agent_2)) < 3
    OR EXISTS (SELECT 1 FROM public.notifications WHERE type = 'missed_call' AND user_id IN (viewer, owner_b)) THEN
    RAISE EXCEPTION 'An unassigned callback belongs to the calling team only';
  END IF;

  -- 7. Answered, declined and outbound outcomes never create a callback.
  INSERT INTO public.call_sessions (account_id, phone_number_id, conversation_id, contact_id, wa_call_id, offer_sdp, status, direction, answered_by, connected_at, end_reason) VALUES
    (a, '910000000000001', thread, contact, 'calls-4', '', 'ended', 'USER_INITIATED', agent_1, now(), 'hung_up_by_agent'),
    (a, '910000000000001', thread, contact, 'calls-5', '', 'rejected', 'USER_INITIATED', NULL, NULL, 'rejected_by_agent'),
    (a, '910000000000001', thread, contact, 'calls-6', '', 'claimed', 'BUSINESS_INITIATED', agent_1, NULL, NULL),
    (a, '910000000000001', thread, contact, 'calls-7', '', 'connected', 'BUSINESS_INITIATED', agent_1, now(), NULL);
  PERFORM public.finish_whatsapp_call(a, '910000000000001', 'calls-4', thread, contact, 0, now(), 'completed');
  PERFORM public.finish_whatsapp_call(a, '910000000000001', 'calls-5', thread, contact, 0, now(), 'completed');
  PERFORM public.finish_whatsapp_call(a, '910000000000001', 'calls-6', thread, contact, 0, now(), 'completed', 'BUSINESS_INITIATED');
  PERFORM public.finish_whatsapp_call(a, '910000000000001', 'calls-7', thread, contact, 42, now(), 'completed', 'BUSINESS_INITIATED');
  IF (SELECT string_agg(outcome, ',' ORDER BY wa_call_id) FROM public.call_sessions WHERE wa_call_id BETWEEN 'calls-4' AND 'calls-7')
      <> 'accepted,rejected,failed,accepted'
    OR EXISTS (SELECT 1 FROM public.contact_tasks t JOIN public.call_sessions c ON c.id = t.call_session_id WHERE c.wa_call_id BETWEEN 'calls-4' AND 'calls-7')
    OR EXISTS (SELECT 1 FROM public.deals WHERE account_id = a) THEN
    RAISE EXCEPTION 'Only a missed incoming call creates a callback';
  END IF;

  -- 8. Transcription needs the setting, live consent and no opt-out.
  INSERT INTO public.call_sessions (account_id, phone_number_id, conversation_id, contact_id, wa_call_id, offer_sdp, status, answered_by)
    VALUES (a, '910000000000001', thread, contact, 'calls-8', 'v=0', 'claimed', agent_2) RETURNING id INTO ring;
  PERFORM public.record_call_transcription_consent(a, contact, owner_a, true, 'fixture', 'ref', 'Calidad de atención', NULL);
  IF public.opt_in_call_transcription(a, ring, contact) IS NOT NULL THEN RAISE EXCEPTION 'Transcription is off for this company'; END IF;
  UPDATE public.call_workspace_settings SET transcription_enabled = true WHERE account_id = a;
  UPDATE public.call_sessions SET transcription_skipped = true WHERE id = ring;
  IF public.opt_in_call_transcription(a, ring, contact) IS NOT NULL THEN RAISE EXCEPTION 'The agent skipped transcription'; END IF;
  UPDATE public.call_sessions SET transcription_skipped = false WHERE id = ring;
  IF public.opt_in_call_transcription(b, ring, contact) IS NOT NULL
    OR public.record_call_transcription_consent(b, contact, owner_b, true, 'fixture', 'ref', 'x', NULL) IS NOT NULL THEN
    RAISE EXCEPTION 'Consent belongs to one company';
  END IF;
  IF public.opt_in_call_transcription(a, ring, contact) IS DISTINCT FROM 'Calidad de atención' THEN RAISE EXCEPTION 'Live consent was ignored'; END IF;
  -- now() is fixed in a transaction: age the grant so the revocation is newer.
  UPDATE public.call_transcription_consents SET recorded_at = now() - interval '1 hour' WHERE account_id = a;
  PERFORM public.record_call_transcription_consent(a, contact, owner_a, false, 'fixture', 'ref', 'Calidad de atención', NULL);
  IF (SELECT state FROM public.call_transcripts WHERE call_session_id = ring) <> 'unavailable'
    OR public.opt_in_call_transcription(a, ring, contact) IS NOT NULL THEN
    RAISE EXCEPTION 'A revocation must stop the current and following calls';
  END IF;

  -- 8b. A call whose end was lost stops holding the agent after three minutes.
  UPDATE public.call_sessions SET status = 'ended' WHERE account_id = a AND status IN ('claimed', 'connected');
  INSERT INTO public.call_sessions (account_id, phone_number_id, conversation_id, contact_id, wa_call_id, offer_sdp, status, answered_by, connected_at, last_seen_at)
    VALUES (a, '910000000000001', thread, contact, 'calls-9', '', 'connected', agent_1, now() - interval '1 hour', now() - interval '1 minute');
  IF agent_1 IN (SELECT public.call_available_agents(a, now())) THEN RAISE EXCEPTION 'An agent on a live call is busy'; END IF;
  UPDATE public.call_sessions SET last_seen_at = now() - interval '4 minutes' WHERE wa_call_id = 'calls-9';
  IF agent_1 NOT IN (SELECT public.call_available_agents(a, now())) THEN RAISE EXCEPTION 'A lost call must not hold the agent'; END IF;

  -- 8c. Deleting the contact takes the permission to delete transcripts.
  UPDATE public.call_transcripts SET state = 'available', transcript_text = 'fixture' WHERE call_session_id = ring;

  -- 9. A call the owner handled, to check team visibility below.
  UPDATE public.call_sessions SET answered_by = agent_2 WHERE wa_call_id = 'calls-7';
END
$$;

-- 10. What each person can read through the browser role.
CREATE FUNCTION pg_temp.visible_calls(p_user uuid) RETURNS text LANGUAGE plpgsql AS $$
DECLARE seen text;
BEGIN
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', p_user::text, true);
  SET LOCAL ROLE authenticated;
  SELECT concat(
    (SELECT count(*) FROM public.call_sessions), '/',
    (SELECT count(*) FROM public.messages WHERE content_type = 'call')) INTO seen;
  RESET ROLE;
  RETURN seen;
END
$$;

DO $$
DECLARE total integer; a uuid := current_setting('calls_test.a')::uuid;
BEGIN
  SELECT count(*) INTO total FROM public.call_sessions WHERE account_id = a;
  IF split_part(pg_temp.visible_calls('d6000000-0000-4000-8000-000000000001'), '/', 1)::int <> total THEN
    RAISE EXCEPTION 'The owner sees every call of the company';
  END IF;
  IF pg_temp.visible_calls('d6000000-0000-4000-8000-000000000004') <> '0/0' THEN RAISE EXCEPTION 'Calls leaked to another company'; END IF;
  IF pg_temp.visible_calls('d6000000-0000-4000-8000-000000000005') <> '0/0' THEN RAISE EXCEPTION 'A viewer has no call access by default'; END IF;
  IF split_part(pg_temp.visible_calls('d6000000-0000-4000-8000-000000000002'), '/', 1)::int >= total THEN
    RAISE EXCEPTION 'An agent only sees their own calls';
  END IF;

  UPDATE public.profiles SET account_role = 'supervisor' WHERE user_id = 'd6000000-0000-4000-8000-000000000002';
  IF split_part(pg_temp.visible_calls('d6000000-0000-4000-8000-000000000002'), '/', 1)::int <> total THEN
    RAISE EXCEPTION 'A supervisor sees the calls of both agents';
  END IF;
  INSERT INTO public.workspace_role_permissions (account_id, role, permission, allowed) VALUES
    (a, 'supervisor', 'calls.read_team', false), (a, 'supervisor', 'calls.read_own', false), (a, 'supervisor', 'calls.control', false);
  IF pg_temp.visible_calls('d6000000-0000-4000-8000-000000000002') <> '0/0' THEN
    RAISE EXCEPTION 'Revoking permissions must remove direct access at once';
  END IF;
END
$$;

DO $$
BEGIN
  PERFORM set_config('request.jwt.claims', '{"sub":"d6000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
  PERFORM set_config('request.jwt.claim.sub', 'd6000000-0000-4000-8000-000000000003', true);
  SET LOCAL ROLE authenticated;
  BEGIN
    DELETE FROM public.contacts WHERE id = 'd6000000-0000-4000-8000-000000000101';
    RAISE EXCEPTION 'An agent deleted transcripts through the contact' USING ERRCODE = 'P0001';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  RESET ROLE;
END
$$;

-- 11. SDP, transcripts, consents and grants never reach the browser role.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['call_transcripts', 'call_transcription_consents', 'whatsapp_call_grants', 'call_workspace_settings', 'call_agent_schedule', 'web_push_subscriptions'] LOOP
    IF has_table_privilege('authenticated', 'public.' || t, 'SELECT') OR has_table_privilege('anon', 'public.' || t, 'SELECT') THEN
      RAISE EXCEPTION '% must not be readable from the browser', t;
    END IF;
  END LOOP;
  IF has_column_privilege('authenticated', 'public.call_sessions', 'offer_sdp', 'SELECT')
    OR has_column_privilege('authenticated', 'public.call_sessions', 'outgoing_sdp_answer', 'SELECT')
    OR has_function_privilege('authenticated', 'public.finish_whatsapp_call(uuid,text,text,uuid,uuid,integer,timestamptz,text,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Signalling must stay on the server';
  END IF;
END
$$;

SELECT 'calls: ok' AS result;
ROLLBACK;
