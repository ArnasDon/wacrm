CREATE TABLE public.whatsapp_call_grants (
  account_id uuid NOT NULL REFERENCES public.accounts ON DELETE CASCADE,
  phone_number_id text NOT NULL,
  recipient text NOT NULL,
  provider_message_id text NOT NULL,
  granted boolean NOT NULL,
  occurred_at timestamptz NOT NULL,
  PRIMARY KEY (account_id, phone_number_id, recipient)
);
ALTER TABLE public.whatsapp_call_grants ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.whatsapp_call_grants FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.whatsapp_call_grants TO service_role;

CREATE FUNCTION public.record_whatsapp_call_grant(
  p_account uuid, p_line text, p_recipient text, p_message text, p_granted boolean, p_at timestamptz
) RETURNS void LANGUAGE sql SET search_path = '' AS $$
  INSERT INTO public.whatsapp_call_grants
    (account_id, phone_number_id, recipient, provider_message_id, granted, occurred_at)
  VALUES (p_account, p_line, p_recipient, p_message, p_granted, p_at)
  ON CONFLICT (account_id, phone_number_id, recipient) DO UPDATE SET
    provider_message_id = excluded.provider_message_id, granted = excluded.granted, occurred_at = excluded.occurred_at
  WHERE excluded.occurred_at > whatsapp_call_grants.occurred_at OR
    (excluded.occurred_at = whatsapp_call_grants.occurred_at AND NOT excluded.granted)
$$;
REVOKE EXECUTE ON FUNCTION public.record_whatsapp_call_grant(uuid,text,text,text,boolean,timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_whatsapp_call_grant(uuid,text,text,text,boolean,timestamptz) TO service_role;

-- Access to call entries in the thread follows the same live permissions as
-- call history, including rows sent via Postgres Changes.
CREATE FUNCTION public.can_read_call_message(p_conversation uuid, p_call text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.conversations c
    LEFT JOIN public.call_sessions s ON s.account_id = c.account_id
      AND s.wa_call_id = p_call AND s.conversation_id = c.id
    WHERE c.id = p_conversation AND (
      public.has_account_permission(c.account_id, 'calls.read_team') OR
      (public.has_account_permission(c.account_id, 'calls.read_own') AND
        (s.answered_by = auth.uid() OR (s.answered_by IS NULL AND s.assigned_at_ring = auth.uid())))
    )
  )
$$;
REVOKE EXECUTE ON FUNCTION public.can_read_call_message(uuid,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_read_call_message(uuid,text) TO authenticated;
CREATE POLICY call_message_read ON public.messages AS RESTRICTIVE FOR SELECT TO authenticated
  USING (content_type <> 'call' OR public.can_read_call_message(conversation_id, message_id));

CREATE OR REPLACE FUNCTION public.process_due_tasks()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_user uuid := auth.uid();
  v_account uuid;
  v_count integer := 0;
  v_task record;
BEGIN
  SELECT account_id INTO v_account FROM public.profiles WHERE user_id = v_user;
  IF v_account IS NULL THEN RETURN 0; END IF;

  FOR v_task IN SELECT t.* FROM public.contact_tasks t
    WHERE t.account_id = v_account AND t.due_at <= now()
      AND t.completed_at IS NULL AND t.notified_at IS NULL
      AND (t.created_by = v_user OR t.assigned_user_id = v_user OR
        (t.call_session_id IS NOT NULL AND t.assigned_user_id IS NULL
          AND public.has_account_permission(v_account, 'calls.control')))
    FOR UPDATE SKIP LOCKED
  LOOP
    UPDATE public.contact_tasks SET notified_at = now(), updated_at = now() WHERE id = v_task.id;
    INSERT INTO public.notifications
      (account_id, user_id, type, conversation_id, contact_id, actor_user_id, title, body)
    SELECT v_account, p.user_id, 'task_due', v_task.conversation_id, v_task.contact_id,
      v_task.created_by, v_task.title, coalesce(v_task.notes, '')
    FROM public.profiles p WHERE p.account_id = v_account AND (
      p.user_id = coalesce(v_task.assigned_user_id, v_task.created_by) OR
      (v_task.call_session_id IS NOT NULL AND v_task.assigned_user_id IS NULL
        AND public.account_user_has_permission(v_account, p.user_id, 'calls.control'))
    );
    v_count := v_count + 1;
  END LOOP;
  RETURN v_count;
END
$$;
