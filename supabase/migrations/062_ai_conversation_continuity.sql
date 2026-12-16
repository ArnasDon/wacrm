-- Preserve existing configured caps and protect all legacy pauses.
ALTER TABLE public.ai_configs
  ALTER COLUMN auto_reply_max_per_conversation SET DEFAULT 50,
  ADD COLUMN IF NOT EXISTS auto_reply_unlimited boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS auto_reply_reset_hours integer NOT NULL DEFAULT 24 CHECK (auto_reply_reset_hours BETWEEN 1 AND 720),
  ADD COLUMN IF NOT EXISTS auto_reply_resume_idle boolean NOT NULL DEFAULT true;

ALTER TABLE public.conversations
  ADD COLUMN IF NOT EXISTS ai_pause_reason text CHECK (ai_pause_reason IN (
    'commercial_closed', 'inactive', 'reply_limit', 'technical', 'manual',
    'medical', 'complaint', 'human_requested', 'needs_human', 'legacy'
  )),
  ADD COLUMN IF NOT EXISTS ai_paused_at timestamptz,
  ADD COLUMN IF NOT EXISTS ai_paused_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS ai_last_inbound_at timestamptz,
  ADD COLUMN IF NOT EXISTS ai_dispatch_id uuid;

UPDATE public.conversations
SET ai_pause_reason = 'legacy'
WHERE ai_autoreply_disabled AND ai_pause_reason IS NULL;

CREATE TABLE IF NOT EXISTS public.ai_conversation_state_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  conversation_id uuid NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  previous_reason text,
  next_reason text,
  actor_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ai_conversation_state_events_lookup
  ON public.ai_conversation_state_events(account_id, conversation_id, created_at DESC);
GRANT SELECT ON public.ai_conversation_state_events TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_conversation_state_events TO service_role;
ALTER TABLE public.ai_conversation_state_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY ai_conversation_state_events_select ON public.ai_conversation_state_events
  FOR SELECT TO authenticated USING (
    public.has_account_permission(account_id, 'conversations.read') AND
    EXISTS (SELECT 1 FROM public.conversations c
            WHERE c.id = conversation_id AND c.account_id = ai_conversation_state_events.account_id)
  );

CREATE OR REPLACE FUNCTION public.audit_ai_conversation_state() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF OLD.ai_pause_reason IS NULL AND NOT OLD.ai_autoreply_disabled
     AND NEW.status = 'closed' AND OLD.status <> 'closed'
     AND NEW.assigned_agent_id IS NULL AND NOT NEW.ai_autoreply_disabled THEN
    NEW.ai_pause_reason := 'commercial_closed';
    NEW.ai_autoreply_disabled := true;
  END IF;
  IF NEW.ai_autoreply_disabled AND NEW.ai_pause_reason IS NULL THEN
    NEW.ai_pause_reason := 'manual';
  ELSIF NOT NEW.ai_autoreply_disabled THEN
    NEW.ai_pause_reason := NULL;
  END IF;

  IF NEW.ai_pause_reason IS DISTINCT FROM OLD.ai_pause_reason
     OR NEW.ai_autoreply_disabled IS DISTINCT FROM OLD.ai_autoreply_disabled THEN
    NEW.ai_paused_at := CASE WHEN NEW.ai_autoreply_disabled THEN now() END;
    NEW.ai_paused_by := CASE WHEN NEW.ai_autoreply_disabled THEN auth.uid() END;
    INSERT INTO public.ai_conversation_state_events
      (account_id, conversation_id, previous_reason, next_reason, actor_user_id)
    VALUES (NEW.account_id, NEW.id, OLD.ai_pause_reason, NEW.ai_pause_reason, auth.uid());
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS audit_ai_conversation_state ON public.conversations;
CREATE TRIGGER audit_ai_conversation_state
  BEFORE UPDATE OF ai_autoreply_disabled, ai_pause_reason, status ON public.conversations
  FOR EACH ROW EXECUTE FUNCTION public.audit_ai_conversation_state();
REVOKE EXECUTE ON FUNCTION public.audit_ai_conversation_state() FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS public.ai_reply_dispatches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  conversation_id uuid NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  source_kind text NOT NULL CHECK (source_kind IN ('message', 'missed_call')),
  source_id text NOT NULL CHECK (char_length(source_id) BETWEEN 1 AND 512),
  activity_at timestamptz NOT NULL,
  send_reserved boolean NOT NULL DEFAULT false,
  UNIQUE(account_id, conversation_id, source_kind, source_id)
);
REVOKE ALL ON public.ai_reply_dispatches FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_reply_dispatches TO service_role;
ALTER TABLE public.ai_reply_dispatches ENABLE ROW LEVEL SECURITY;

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
BEGIN
  SELECT * INTO c FROM public.conversations
    WHERE id = p_conversation AND account_id = p_account AND contact_id = p_contact FOR UPDATE;
  IF NOT FOUND OR c.assigned_agent_id IS NOT NULL
     OR NOT EXISTS (SELECT 1 FROM public.contacts WHERE id = p_contact AND account_id = p_account)
     OR (c.ai_last_inbound_at IS NOT NULL AND c.ai_last_inbound_at > activity) THEN RETURN; END IF;
  SELECT * INTO cfg FROM public.ai_configs
    WHERE account_id = p_account AND is_active AND auto_reply_enabled;
  IF NOT FOUND OR activity IS NULL OR activity < now() - interval '24 hours' THEN RETURN; END IF;
  renew := c.ai_last_inbound_at IS NOT NULL
    AND c.ai_last_inbound_at <= activity - make_interval(hours => cfg.auto_reply_reset_hours);

  -- A pause without a recorded reason is protected too.
  IF c.ai_autoreply_disabled AND (
    c.ai_pause_reason = 'commercial_closed'
    OR (c.ai_pause_reason = 'inactive' AND (p_kind = 'missed_call' OR cfg.auto_reply_resume_idle))
    OR (c.ai_pause_reason = 'reply_limit' AND (renew OR cfg.auto_reply_unlimited))
    OR (c.ai_pause_reason = 'technical' AND renew AND cfg.auto_reply_resume_idle)
  ) IS NOT TRUE THEN
    -- Trickle traffic during a quota pause restarts the inactivity timer.
    IF c.ai_pause_reason = 'reply_limit' THEN
      UPDATE public.conversations SET ai_last_inbound_at = activity WHERE id = c.id;
    END IF;
    RETURN;
  END IF;

  INSERT INTO public.ai_reply_dispatches(account_id, conversation_id, source_kind, source_id, activity_at)
    VALUES (p_account, p_conversation, p_kind, p_source, activity)
    ON CONFLICT (account_id, conversation_id, source_kind, source_id) DO NOTHING
    RETURNING id INTO job_id;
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
BEGIN
  SELECT * INTO c FROM public.conversations
    WHERE id = p_conversation AND account_id = p_account FOR UPDATE;
  IF NOT FOUND OR c.ai_dispatch_id IS DISTINCT FROM p_dispatch
     OR c.ai_autoreply_disabled OR c.assigned_agent_id IS NOT NULL THEN RETURN false; END IF;
  SELECT * INTO cfg FROM public.ai_configs WHERE account_id = p_account AND is_active AND auto_reply_enabled;
  IF NOT FOUND OR (NOT p_transfer AND NOT cfg.auto_reply_unlimited
       AND c.ai_reply_count >= cfg.auto_reply_max_per_conversation) THEN RETURN false; END IF;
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

-- The assignment path has its own durable trigger. Unassigned handoffs
-- notify the account’s agent queue directly.
ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE public.notifications ADD CONSTRAINT notifications_type_check
  CHECK (type IN ('conversation_assigned', 'deal_assigned', 'task_due', 'ai_handoff'));

CREATE OR REPLACE FUNCTION public.finish_ai_handoff(
  p_account uuid, p_conversation uuid, p_dispatch uuid, p_reason text,
  p_summary text, p_target uuid
) RETURNS SETOF uuid LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  c public.conversations%ROWTYPE;
  recipients uuid[];
BEGIN
  SELECT * INTO c FROM public.conversations WHERE id = p_conversation AND account_id = p_account FOR UPDATE;
  IF NOT FOUND OR c.ai_dispatch_id IS DISTINCT FROM p_dispatch
     OR c.ai_autoreply_disabled OR c.assigned_agent_id IS NOT NULL THEN RETURN; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.user_id = p_target AND p.account_id = p_account
       AND p.account_role::text IN ('agent','supervisor','admin','owner')) THEN p_target := NULL; END IF;
  UPDATE public.conversations SET ai_autoreply_disabled = true, ai_pause_reason = p_reason,
    ai_handoff_summary = p_summary, assigned_agent_id = p_target, ai_dispatch_id = NULL
    WHERE id = c.id;
  IF p_target IS NOT NULL THEN
    RETURN NEXT p_target;
    RETURN;
  END IF;
  SELECT ARRAY(SELECT p.user_id FROM public.profiles p WHERE p.account_id = p_account
    AND p.account_role::text IN ('agent','supervisor','admin','owner')) INTO recipients;
  INSERT INTO public.notifications(account_id, user_id, type, conversation_id, contact_id, title, body)
    SELECT p_account, recipient, 'ai_handoff', c.id, c.contact_id,
      'Conversación pendiente de atención', 'Revisa el motivo de la transferencia en la bandeja.'
      FROM unnest(recipients) AS recipient;
  RETURN QUERY SELECT unnest(recipients);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.begin_ai_reply(uuid, uuid, uuid, text, text, timestamptz),
  public.reserve_ai_reply(uuid, uuid, uuid, boolean),
  public.finish_ai_handoff(uuid, uuid, uuid, text, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.begin_ai_reply(uuid, uuid, uuid, text, text, timestamptz),
  public.reserve_ai_reply(uuid, uuid, uuid, boolean),
  public.finish_ai_handoff(uuid, uuid, uuid, text, text, uuid) TO service_role;
