-- Spec 03. Existing assignments and migrations are preserved.
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS handoff_pending boolean NOT NULL DEFAULT false;
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS handoff_claimed_at timestamptz;
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS handoff_flagged_at timestamptz;
CREATE INDEX IF NOT EXISTS idx_handoff_unclaimed ON conversations(account_id, handoff_flagged_at)
  WHERE handoff_pending AND assigned_agent_id IS NULL;

CREATE TABLE IF NOT EXISTS handoff_settings (
  account_id uuid PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  timezone text NOT NULL,
  hours jsonb NOT NULL,
  reminder_minutes integer NOT NULL DEFAULT 30 CHECK (reminder_minutes BETWEEN 1 AND 1440)
);
ALTER TABLE handoff_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY handoff_settings_read ON handoff_settings FOR SELECT USING (is_account_member(account_id));
CREATE POLICY handoff_settings_write ON handoff_settings FOR ALL USING (is_account_member(account_id, 'owner'))
  WITH CHECK (is_account_member(account_id, 'owner'));
GRANT SELECT, INSERT, UPDATE, DELETE ON handoff_settings TO authenticated;
GRANT ALL ON handoff_settings TO service_role;

CREATE TABLE IF NOT EXISTS handoff_push_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  endpoint text NOT NULL UNIQUE,
  subscription jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE handoff_push_subscriptions ENABLE ROW LEVEL SECURITY;
-- Server-only access prevents exposing subscription secrets to other clients.
REVOKE ALL ON handoff_push_subscriptions FROM anon, authenticated;
GRANT ALL ON handoff_push_subscriptions TO service_role;

CREATE TABLE IF NOT EXISTS handoff_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  dedupe_key text NOT NULL UNIQUE,
  conversation_ids uuid[] NOT NULL,
  kind text NOT NULL CHECK (kind IN ('handoff','digest','reminder')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS handoff_deliveries (
  job_id uuid NOT NULL REFERENCES handoff_jobs(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sending','sent','skipped')),
  leased_at timestamptz,
  PRIMARY KEY (job_id,user_id)
);
ALTER TABLE handoff_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE handoff_deliveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON handoff_jobs, handoff_deliveries FROM anon, authenticated;
GRANT ALL ON handoff_jobs, handoff_deliveries TO service_role;

CREATE OR REPLACE FUNCTION claim_handoff(p_conversation uuid)
RETURNS TABLE(won boolean, assignee uuid, claimed_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE a uuid; t timestamptz;
BEGIN
  UPDATE conversations c SET assigned_agent_id = auth.uid(), handoff_claimed_at = now()
  WHERE c.id = p_conversation AND c.handoff_pending AND c.assigned_agent_id IS NULL
    AND is_account_member(c.account_id, 'agent')
  RETURNING c.assigned_agent_id, c.handoff_claimed_at INTO a,t;
  IF FOUND THEN RETURN QUERY SELECT true,a,t; RETURN; END IF;
  RETURN QUERY SELECT false,c.assigned_agent_id,c.handoff_claimed_at FROM conversations c
    WHERE c.id = p_conversation AND is_account_member(c.account_id);
END $$;
REVOKE ALL ON FUNCTION claim_handoff(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION claim_handoff(uuid) TO authenticated;

-- Prevent legacy assignment controls from overwriting a claimed handoff.
CREATE OR REPLACE FUNCTION guard_handoff_assignment() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND OLD.handoff_pending
     AND NEW.assigned_agent_id IS DISTINCT FROM OLD.assigned_agent_id THEN
    IF OLD.assigned_agent_id IS NULL THEN
      IF NEW.assigned_agent_id IS DISTINCT FROM auth.uid() OR NOT is_account_member(OLD.account_id,'agent') THEN
        RAISE EXCEPTION 'Only an agent can claim an unclaimed handoff';
      END IF;
      NEW.handoff_claimed_at := now();
    ELSE
      IF NOT is_account_member(OLD.account_id,'owner') THEN
        RAISE EXCEPTION 'Only the owner can reassign a handoff';
      END IF;
      NEW.handoff_claimed_at := CASE WHEN NEW.assigned_agent_id IS NULL THEN NULL ELSE now() END;
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER guard_handoff_assignment BEFORE UPDATE OF assigned_agent_id ON conversations
FOR EACH ROW EXECUTE FUNCTION guard_handoff_assignment();

-- In-app notifications remain available alongside push and email.
ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_type_check
  CHECK (type IN ('conversation_assigned','handoff'));

ALTER TABLE conversations ADD COLUMN IF NOT EXISTS handoff_reply_text text;
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS handoff_reply_sent_at timestamptz;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS handoff_job_id uuid REFERENCES handoff_jobs(id) ON DELETE CASCADE;
CREATE UNIQUE INDEX IF NOT EXISTS idx_notification_handoff_job ON notifications(handoff_job_id,user_id)
  WHERE handoff_job_id IS NOT NULL;

-- Flagging and enqueuing are one transaction. A human who took over meanwhile wins.
CREATE OR REPLACE FUNCTION flag_ai_handoff(p_account uuid, p_conversation uuid, p_summary text,
  p_reply text, p_sent boolean) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE job uuid;
BEGIN
  UPDATE conversations SET ai_autoreply_disabled=true, ai_handoff_summary=p_summary,
    handoff_pending=true, handoff_flagged_at=now(), handoff_claimed_at=NULL,
    handoff_reply_text=p_reply, handoff_reply_sent_at=CASE WHEN p_sent THEN now() ELSE NULL END
  WHERE id=p_conversation AND account_id=p_account AND assigned_agent_id IS NULL
    AND NOT ai_autoreply_disabled AND NOT handoff_pending;
  IF NOT FOUND THEN RETURN NULL; END IF;
  INSERT INTO handoff_jobs(account_id,dedupe_key,conversation_ids,kind)
    VALUES(p_account,'handoff:' || p_conversation || ':' || gen_random_uuid(),ARRAY[p_conversation],'handoff')
    RETURNING id INTO job;
  RETURN job;
END $$;
REVOKE ALL ON FUNCTION flag_ai_handoff(uuid,uuid,text,text,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION flag_ai_handoff(uuid,uuid,text,text,boolean) TO service_role;

-- Lease deliveries so overlapping cron invocations do not normally duplicate sends.
CREATE OR REPLACE FUNCTION lease_handoff_delivery(p_job uuid,p_user uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE handoff_deliveries SET status='sending',leased_at=now()
  WHERE job_id=p_job AND user_id=p_user AND
    (status='pending' OR (status='sending' AND leased_at < now()-interval '5 minutes'));
  RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION lease_handoff_delivery(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION lease_handoff_delivery(uuid,uuid) TO service_role;
ALTER TABLE handoff_jobs ADD COLUMN IF NOT EXISTS completed_at timestamptz;
DROP INDEX IF EXISTS idx_notification_handoff_job;
CREATE UNIQUE INDEX idx_notification_handoff_job ON notifications(handoff_job_id,user_id);
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS handoff_reply_lease_at timestamptz;
CREATE OR REPLACE FUNCTION lease_handoff_reply(p_conversation uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE conversations SET handoff_reply_lease_at=now()
  WHERE id=p_conversation AND handoff_pending AND handoff_reply_sent_at IS NULL
    AND handoff_reply_text IS NOT NULL
    AND (handoff_reply_lease_at IS NULL OR handoff_reply_lease_at < now()-interval '5 minutes');
  RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION lease_handoff_reply(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION lease_handoff_reply(uuid) TO service_role;
CREATE OR REPLACE FUNCTION reserve_handoff_start(p_account uuid,p_conversation uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE conversations SET handoff_reply_lease_at=now()
  WHERE id=p_conversation AND account_id=p_account AND assigned_agent_id IS NULL
    AND NOT ai_autoreply_disabled AND NOT handoff_pending
    AND (handoff_reply_lease_at IS NULL OR handoff_reply_lease_at < now()-interval '5 minutes');
  RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION reserve_handoff_start(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION reserve_handoff_start(uuid,uuid) TO service_role;
-- Former members must not retain access to previously delivered notifications.
DROP POLICY IF EXISTS notifications_select ON notifications;
CREATE POLICY notifications_select ON notifications FOR SELECT
  USING (auth.uid()=user_id AND is_account_member(account_id));
DROP POLICY IF EXISTS notifications_update ON notifications;
CREATE POLICY notifications_update ON notifications FOR UPDATE
  USING (auth.uid()=user_id AND is_account_member(account_id))
  WITH CHECK (auth.uid()=user_id AND is_account_member(account_id));

CREATE OR REPLACE FUNCTION remove_former_handoff_subscriptions() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF OLD.account_id IS DISTINCT FROM NEW.account_id THEN
    DELETE FROM handoff_push_subscriptions WHERE user_id=OLD.user_id AND account_id=OLD.account_id;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER remove_former_handoff_subscriptions AFTER UPDATE OF account_id ON profiles
FOR EACH ROW EXECUTE FUNCTION remove_former_handoff_subscriptions();

CREATE OR REPLACE FUNCTION guard_handoff_assignment() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF OLD.handoff_pending AND NEW.assigned_agent_id IS DISTINCT FROM OLD.assigned_agent_id THEN
    IF NEW.assigned_agent_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM profiles WHERE user_id=NEW.assigned_agent_id AND account_id=OLD.account_id
        AND account_role <> 'viewer'
    ) THEN RAISE EXCEPTION 'Assignee must be an account agent'; END IF;
    IF auth.uid() IS NOT NULL THEN
      -- Resuming the bot explicitly clears the handoff and releases the assignment.
      IF NOT NEW.handoff_pending AND NOT NEW.ai_autoreply_disabled AND NEW.assigned_agent_id IS NULL
        THEN RETURN NEW; END IF;
      IF OLD.assigned_agent_id IS NULL THEN
        IF NEW.assigned_agent_id IS DISTINCT FROM auth.uid() OR NOT is_account_member(OLD.account_id,'agent')
          THEN RAISE EXCEPTION 'Only an agent can claim an unclaimed handoff'; END IF;
      ELSIF NOT is_account_member(OLD.account_id,'owner') THEN
        RAISE EXCEPTION 'Only the owner can reassign a handoff';
      END IF;
    END IF;
    NEW.handoff_claimed_at := CASE WHEN NEW.assigned_agent_id IS NULL THEN NULL ELSE now() END;
  END IF;
  RETURN NEW;
END $$;

-- Preserve the invitation safeguard for the new account tables.
CREATE OR REPLACE FUNCTION public.redeem_invitation(
  p_token_hash TEXT
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_inv account_invitations%ROWTYPE;
  v_old_account_id UUID;
  v_old_account_owner UUID;
  v_has_other_members BOOLEAN;
  v_has_data BOOLEAN;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_inv
  FROM account_invitations
  WHERE token_hash = p_token_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invitation not found' USING ERRCODE = '22023';
  END IF;
  IF v_inv.accepted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Invitation has already been redeemed'
      USING ERRCODE = '22023';
  END IF;
  IF v_inv.expires_at <= NOW() THEN
    RAISE EXCEPTION 'Invitation has expired' USING ERRCODE = '22023';
  END IF;

  SELECT p.account_id, a.owner_user_id
  INTO v_old_account_id, v_old_account_owner
  FROM profiles p
  JOIN accounts a ON a.id = p.account_id
  WHERE p.user_id = v_caller_id
  FOR UPDATE OF p, a;

  IF v_old_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no profile' USING ERRCODE = '42501';
  END IF;

  IF v_old_account_id = v_inv.account_id THEN
    RAISE EXCEPTION 'You are already a member of this account'
      USING ERRCODE = '23505';
  END IF;

  IF v_old_account_owner <> v_caller_id THEN
    RAISE EXCEPTION 'You are already in a shared account; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM profiles
    WHERE account_id = v_old_account_id
      AND user_id <> v_caller_id
  ) INTO v_has_other_members;

  IF v_has_other_members THEN
    RAISE EXCEPTION 'Your account has other members; remove them or transfer ownership before joining another account'
      USING ERRCODE = '23505';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM contacts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM conversations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM broadcasts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automation_logs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automation_pending_executions WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flows WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flow_runs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM pipelines WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM deals WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM message_templates WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM tags WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM custom_fields WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM contact_notes WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM whatsapp_config WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM api_keys WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM webhook_endpoints WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM quick_replies WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM notifications WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_configs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_knowledge_documents WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_knowledge_chunks WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_usage_log WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM handoff_settings WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM handoff_push_subscriptions WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM handoff_jobs WHERE account_id = v_old_account_id
    LIMIT 1
  ) INTO v_has_data;

  IF v_has_data THEN
    RAISE EXCEPTION 'Your account already contains data; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  UPDATE profiles
  SET account_id = v_inv.account_id,
      account_role = v_inv.role
  WHERE user_id = v_caller_id;

  UPDATE account_invitations
  SET accepted_at = NOW(),
      accepted_by_user_id = v_caller_id
  WHERE id = v_inv.id;

  DELETE FROM accounts WHERE id = v_old_account_id;

  RETURN v_inv.account_id;
END;
$$;
REVOKE ALL ON FUNCTION public.redeem_invitation(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.redeem_invitation(text) TO authenticated;
