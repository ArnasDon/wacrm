ALTER TABLE public.call_sessions DROP CONSTRAINT call_sessions_direction_check;
ALTER TABLE public.call_sessions ADD CHECK (direction IN ('USER_INITIATED', 'BUSINESS_INITIATED'));
ALTER TABLE public.call_sessions ADD COLUMN priority_until timestamptz,
  ADD COLUMN assigned_at_ring uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN escalated_at timestamptz,
  ADD COLUMN followup_started_at timestamptz,
  ADD COLUMN transcription_skipped boolean NOT NULL DEFAULT false;

CREATE TABLE public.call_workspace_settings (
  account_id uuid PRIMARY KEY REFERENCES public.accounts ON DELETE CASCADE,
  phone_number_id text NOT NULL,
  distribution_enabled boolean NOT NULL DEFAULT false,
  outbound_enabled boolean NOT NULL DEFAULT false,
  priority_seconds smallint NOT NULL DEFAULT 15 CHECK (priority_seconds BETWEEN 0 AND 25),
  callback_minutes smallint NOT NULL DEFAULT 30 CHECK (callback_minutes BETWEEN 5 AND 480),
  timezone text NOT NULL DEFAULT 'UTC',
  weekdays smallint[] NOT NULL DEFAULT '{1,2,3,4,5}',
  work_start time NOT NULL DEFAULT '09:00',
  work_end time NOT NULL DEFAULT '18:00',
  CHECK (work_end > work_start AND weekdays <@ ARRAY[1,2,3,4,5,6,7]::smallint[] AND cardinality(weekdays) > 0)
);
ALTER TABLE public.call_workspace_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.call_workspace_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.call_workspace_settings TO service_role;

CREATE TABLE public.call_agent_schedule (
  account_id uuid NOT NULL REFERENCES public.accounts ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users ON DELETE CASCADE,
  weekdays smallint[],
  work_start time,
  work_end time,
  pause_until timestamptz,
  available_until timestamptz,
  PRIMARY KEY (account_id, user_id),
  CHECK (weekdays IS NULL OR (cardinality(weekdays) > 0 AND weekdays <@ ARRAY[1,2,3,4,5,6,7]::smallint[])),
  CHECK ((work_start IS NULL AND work_end IS NULL) OR (work_start IS NOT NULL AND work_end > work_start))
);
ALTER TABLE public.call_agent_schedule ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.call_agent_schedule FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.call_agent_schedule TO service_role;

CREATE FUNCTION public.call_available_agents(p_account uuid, p_at timestamptz)
RETURNS SETOF uuid LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT p.user_id FROM public.profiles p
    JOIN public.call_workspace_settings w ON w.account_id = p.account_id AND w.distribution_enabled
    LEFT JOIN public.call_agent_schedule a ON a.account_id = p.account_id AND a.user_id = p.user_id
    CROSS JOIN LATERAL (SELECT p_at AT TIME ZONE w.timezone AS local_time) z
  WHERE p.account_id = p_account AND public.account_user_has_permission(p_account, p.user_id, 'calls.control')
    AND (a.pause_until IS NULL OR a.pause_until <= p_at)
    AND (a.available_until > p_at OR (
      EXTRACT(ISODOW FROM z.local_time)::smallint = ANY(COALESCE(a.weekdays, w.weekdays))
      AND z.local_time::time >= COALESCE(a.work_start, w.work_start)
      AND z.local_time::time < COALESCE(a.work_end, w.work_end)
    ))
    AND NOT EXISTS (
      SELECT 1 FROM public.call_sessions s
      WHERE s.account_id = p_account AND s.answered_by = p.user_id
        AND ((s.status = 'claimed' AND s.expires_at > p_at) OR
             (s.status = 'connected' AND
              coalesce(s.last_seen_at, s.connected_at, s.answered_at, s.created_at) > p_at - interval '3 minutes'))
    )
$$;

CREATE FUNCTION public.escalate_whatsapp_call(p_account uuid, p_session uuid)
RETURNS uuid[] LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  s public.call_sessions;
  recipients uuid[];
BEGIN
  SELECT * INTO s FROM public.call_sessions
  WHERE id = p_session AND account_id = p_account AND status = 'ringing'
    AND priority_until <= now() AND escalated_at IS NULL AND expires_at > now()
    AND hangup_started_at IS NULL AND direction = 'USER_INITIATED' FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS (
    SELECT 1 FROM public.call_workspace_settings
    WHERE account_id = p_account AND phone_number_id = s.phone_number_id AND distribution_enabled
  ) THEN RETURN NULL; END IF;

  SELECT COALESCE(array_agg(agent_id), '{}'::uuid[]) INTO recipients
  FROM public.call_available_agents(p_account, now()) AS agent_id
  WHERE NOT (agent_id = ANY(s.ring_user_ids));
  UPDATE public.call_sessions SET ring_user_ids = ring_user_ids || recipients, escalated_at = now()
  WHERE id = s.id;
  RETURN recipients;
END
$$;

CREATE INDEX call_sessions_escalation_due ON public.call_sessions(priority_until)
  WHERE status = 'ringing' AND priority_until IS NOT NULL AND escalated_at IS NULL;
CREATE INDEX call_sessions_pending_followup ON public.call_sessions(ended_at)
  WHERE outcome = 'missed' AND followup_started_at IS NULL;
CREATE INDEX call_sessions_participant ON public.call_sessions(account_id, answered_by);

CREATE FUNCTION public.call_working_deadline(p_account uuid, p_user uuid, p_from timestamptz, p_minutes integer)
RETURNS timestamptz LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE
  slot record;
  left_to_schedule interval := make_interval(mins => p_minutes);
BEGIN
  FOR slot IN
    SELECT greatest(p_from, (d.day::date + COALESCE(a.work_start, w.work_start)) AT TIME ZONE w.timezone) AS starts_at,
           (d.day::date + COALESCE(a.work_end, w.work_end)) AT TIME ZONE w.timezone AS ends_at
    FROM public.call_workspace_settings w
    LEFT JOIN public.call_agent_schedule a ON a.account_id = p_account AND a.user_id = p_user
    CROSS JOIN LATERAL generate_series(
      date_trunc('day', p_from AT TIME ZONE w.timezone),
      date_trunc('day', p_from AT TIME ZONE w.timezone) + interval '45 days',
      interval '1 day'
    ) AS d(day)
    WHERE w.account_id = p_account AND EXTRACT(ISODOW FROM d.day)::smallint = ANY(COALESCE(a.weekdays, w.weekdays))
    ORDER BY d.day
  LOOP
    IF slot.ends_at <= slot.starts_at THEN CONTINUE; END IF;
    IF left_to_schedule <= slot.ends_at - slot.starts_at THEN RETURN slot.starts_at + left_to_schedule; END IF;
    left_to_schedule := left_to_schedule - (slot.ends_at - slot.starts_at);
  END LOOP;
  RETURN p_from + make_interval(mins => p_minutes);
END
$$;

CREATE FUNCTION public.call_next_shift(p_account uuid, p_user uuid)
RETURNS timestamptz LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT min((d.day::date + COALESCE(a.work_start, w.work_start)) AT TIME ZONE w.timezone)
  FROM public.call_workspace_settings w
  LEFT JOIN public.call_agent_schedule a ON a.account_id = p_account AND a.user_id = p_user
  CROSS JOIN LATERAL generate_series(
    date_trunc('day', now() AT TIME ZONE w.timezone),
    date_trunc('day', now() AT TIME ZONE w.timezone) + interval '7 days',
    interval '1 day'
  ) AS d(day)
  WHERE w.account_id = p_account AND EXTRACT(ISODOW FROM d.day)::smallint = ANY(COALESCE(a.weekdays, w.weekdays))
    AND ((d.day::date + COALESCE(a.work_start, w.work_start)) AT TIME ZONE w.timezone) > now()
$$;

ALTER TABLE public.contact_tasks ALTER COLUMN created_by DROP NOT NULL;
ALTER TABLE public.contact_tasks DROP CONSTRAINT contact_tasks_created_by_fkey;
ALTER TABLE public.contact_tasks ADD FOREIGN KEY (created_by) REFERENCES auth.users ON DELETE SET NULL;
ALTER TABLE public.contact_tasks ADD COLUMN assigned_user_id uuid REFERENCES auth.users ON DELETE SET NULL,
  ADD COLUMN call_session_id uuid UNIQUE REFERENCES public.call_sessions ON DELETE SET NULL;
DROP POLICY contact_tasks_insert ON public.contact_tasks;
CREATE POLICY contact_tasks_insert ON public.contact_tasks FOR INSERT TO authenticated WITH CHECK (
  public.has_account_permission(account_id, 'conversations.write') AND auth.uid() = created_by
  AND call_session_id IS NULL AND assigned_user_id IS NULL
  AND EXISTS (SELECT 1 FROM public.contacts c WHERE c.id = contact_tasks.contact_id AND c.account_id = contact_tasks.account_id)
  AND (conversation_id IS NULL OR EXISTS (
    SELECT 1 FROM public.conversations c WHERE c.id = contact_tasks.conversation_id
      AND c.account_id = contact_tasks.account_id AND c.contact_id = contact_tasks.contact_id))
);
DROP POLICY contact_tasks_update ON public.contact_tasks;
CREATE POLICY contact_tasks_update ON public.contact_tasks FOR UPDATE TO authenticated USING (
  public.has_account_permission(account_id, 'conversations.write') AND
  (created_by = auth.uid() OR assigned_user_id = auth.uid() OR public.is_account_member(account_id, 'admin')
    OR (call_session_id IS NOT NULL AND assigned_user_id IS NULL))
);
REVOKE UPDATE ON public.contact_tasks FROM authenticated;
GRANT UPDATE (title, notes, due_at, completed_at, notified_at, updated_at) ON public.contact_tasks TO authenticated;

ALTER TABLE public.notifications DROP CONSTRAINT notifications_type_check;
ALTER TABLE public.notifications ADD CONSTRAINT notifications_type_check
  CHECK (type IN ('conversation_assigned', 'deal_assigned', 'task_due', 'ai_handoff', 'missed_call'));

CREATE FUNCTION public.create_missed_call_task()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  settings public.call_workspace_settings;
  responsible uuid;
BEGIN
  IF NEW.outcome IS DISTINCT FROM 'missed' OR OLD.outcome IS NOT NULL OR NEW.contact_id IS NULL THEN RETURN NEW; END IF;
  SELECT * INTO settings FROM public.call_workspace_settings
  WHERE account_id = NEW.account_id AND phone_number_id = NEW.phone_number_id AND distribution_enabled;
  IF NOT FOUND THEN RETURN NEW; END IF;

  SELECT c.assigned_agent_id INTO responsible FROM public.conversations c
  WHERE c.id = NEW.conversation_id AND c.account_id = NEW.account_id
    AND public.account_user_has_permission(NEW.account_id, c.assigned_agent_id, 'calls.control');

  INSERT INTO public.contact_tasks
    (account_id, contact_id, conversation_id, assigned_user_id, call_session_id, title, due_at)
  VALUES (NEW.account_id, NEW.contact_id, NEW.conversation_id, responsible, NEW.id,
    'Devolver llamada de WhatsApp', public.call_working_deadline(NEW.account_id, responsible, NEW.ended_at, settings.callback_minutes))
  ON CONFLICT (call_session_id) DO NOTHING;
  IF NOT FOUND THEN RETURN NEW; END IF;

  INSERT INTO public.notifications (account_id, user_id, type, conversation_id, contact_id, title, body)
  SELECT NEW.account_id, p.user_id, 'missed_call', NEW.conversation_id, NEW.contact_id,
    'Llamada de WhatsApp perdida', 'Hay una devolución de llamada pendiente para este contacto.'
  FROM public.profiles p
  WHERE p.account_id = NEW.account_id AND (responsible IS NULL OR p.user_id = responsible)
    AND public.account_user_has_permission(NEW.account_id, p.user_id, 'calls.control');
  RETURN NEW;
END
$$;

CREATE TRIGGER call_session_missed_task AFTER UPDATE OF outcome ON public.call_sessions
FOR EACH ROW EXECUTE FUNCTION public.create_missed_call_task();

DROP POLICY call_sessions_select ON public.call_sessions;
CREATE POLICY call_sessions_select ON public.call_sessions FOR SELECT TO authenticated USING (
  public.has_account_permission(account_id, 'calls.read_team') OR
  (public.has_account_permission(account_id, 'calls.read_own') AND answered_by = auth.uid()) OR
  (public.has_account_permission(account_id, 'calls.control') AND auth.uid() = ANY(ring_user_ids))
);
REVOKE SELECT ON public.call_sessions FROM PUBLIC, anon, authenticated;
GRANT SELECT (id, account_id, conversation_id, contact_id, status, direction, ring_user_ids,
  answered_by, answered_at, ended_at, created_at, expires_at, duration_seconds, outcome)
  ON public.call_sessions TO authenticated;
CREATE INDEX call_sessions_unfinished ON public.call_sessions(created_at)
  WHERE outcome IS NULL AND status IN ('claimed', 'connected', 'failed', 'ended', 'rejected');

REVOKE EXECUTE ON FUNCTION public.call_available_agents(uuid,timestamptz),
  public.escalate_whatsapp_call(uuid,uuid), public.call_working_deadline(uuid,uuid,timestamptz,integer),
  public.call_next_shift(uuid,uuid), public.create_missed_call_task() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.call_available_agents(uuid,timestamptz),
  public.escalate_whatsapp_call(uuid,uuid), public.call_working_deadline(uuid,uuid,timestamptz,integer),
  public.call_next_shift(uuid,uuid) TO service_role;
