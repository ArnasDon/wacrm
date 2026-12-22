-- Lead privacy, owner-only delete, follow-ups, auto-archive, Web Push.
-- RESTRICTIVE policies are ANDed with the existing account policies, so
-- nothing already in place is loosened or dropped. Re-runnable.

-- ---------- helpers -------------------------------------------------
CREATE OR REPLACE FUNCTION public.agent_can_see_contact(p_contact UUID, p_creator UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM conversations c
                  WHERE c.contact_id = p_contact AND c.assigned_agent_id = auth.uid())
      OR (p_creator = auth.uid()
          AND NOT EXISTS (SELECT 1 FROM conversations c WHERE c.contact_id = p_contact));
$$;

CREATE OR REPLACE FUNCTION public.can_access_contact(p_contact UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM contacts c WHERE c.id = p_contact
    AND (is_account_member(c.account_id, 'admin')
         OR agent_can_see_contact(c.id, c.user_id)));
$$;

-- ---------- lead privacy --------------------------------------------
DROP POLICY IF EXISTS lead_scope ON conversations;
CREATE POLICY lead_scope ON conversations AS RESTRICTIVE FOR ALL TO authenticated
  USING (is_account_member(account_id, 'admin') OR assigned_agent_id = auth.uid())
  WITH CHECK (is_account_member(account_id, 'admin') OR assigned_agent_id = auth.uid());

DROP POLICY IF EXISTS lead_scope_select ON contacts;
CREATE POLICY lead_scope_select ON contacts AS RESTRICTIVE FOR SELECT TO authenticated
  USING (is_account_member(account_id, 'admin') OR agent_can_see_contact(id, user_id));
DROP POLICY IF EXISTS lead_scope_update ON contacts;
CREATE POLICY lead_scope_update ON contacts AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (is_account_member(account_id, 'admin') OR agent_can_see_contact(id, user_id));

DROP POLICY IF EXISTS lead_scope ON contact_notes;
CREATE POLICY lead_scope ON contact_notes AS RESTRICTIVE FOR ALL TO authenticated
  USING (can_access_contact(contact_id)) WITH CHECK (can_access_contact(contact_id));
DROP POLICY IF EXISTS lead_scope ON contact_tags;
CREATE POLICY lead_scope ON contact_tags AS RESTRICTIVE FOR ALL TO authenticated
  USING (can_access_contact(contact_id)) WITH CHECK (can_access_contact(contact_id));
DROP POLICY IF EXISTS lead_scope ON contact_custom_values;
CREATE POLICY lead_scope ON contact_custom_values AS RESTRICTIVE FOR ALL TO authenticated
  USING (can_access_contact(contact_id)) WITH CHECK (can_access_contact(contact_id));

DROP POLICY IF EXISTS lead_scope ON deals;
CREATE POLICY lead_scope ON deals AS RESTRICTIVE FOR ALL TO authenticated
  USING (is_account_member(account_id, 'admin') OR can_access_contact(contact_id))
  WITH CHECK (is_account_member(account_id, 'admin') OR can_access_contact(contact_id));

-- These reach every contact (and run with the service key), so admin+ only.
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['broadcasts','automations','flows','automation_logs','flow_runs'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS admin_only ON %I', t);
    EXECUTE format('CREATE POLICY admin_only ON %I AS RESTRICTIVE FOR ALL TO authenticated
      USING (is_account_member(account_id, ''admin''))
      WITH CHECK (is_account_member(account_id, ''admin''))', t);
  END LOOP;
END $$;

-- A chat started by an agent belongs to that agent.
CREATE OR REPLACE FUNCTION public.default_conversation_assignee()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND NOT is_account_member(NEW.account_id, 'admin') THEN
    NEW.assigned_agent_id := auth.uid();
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS aa_default_assignee ON conversations;
CREATE TRIGGER aa_default_assignee BEFORE INSERT ON conversations
  FOR EACH ROW EXECUTE FUNCTION default_conversation_assignee();

-- Only owner/admin can reassign a lead.
CREATE OR REPLACE FUNCTION public.guard_reassignment()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NOT NULL
     AND NEW.assigned_agent_id IS DISTINCT FROM OLD.assigned_agent_id
     AND NOT is_account_member(OLD.account_id, 'admin') THEN
    RAISE EXCEPTION 'Only the owner or an admin can reassign a lead' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS aa_guard_reassignment ON conversations;
CREATE TRIGGER aa_guard_reassignment BEFORE UPDATE OF assigned_agent_id ON conversations
  FOR EACH ROW EXECUTE FUNCTION guard_reassignment();

-- ---------- owner-only delete ---------------------------------------
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['conversations','contacts','contact_notes','deals','quick_replies',
      'pipelines','tags','custom_fields','broadcasts','automations','flows',
      'message_templates','whatsapp_config'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS owner_delete ON %I', t);
    EXECUTE format('CREATE POLICY owner_delete ON %I AS RESTRICTIVE FOR DELETE TO authenticated
      USING (is_account_member(account_id, ''owner''))', t);
  END LOOP;
END $$;
DROP POLICY IF EXISTS owner_delete ON pipeline_stages;
CREATE POLICY owner_delete ON pipeline_stages AS RESTRICTIVE FOR DELETE TO authenticated
  USING (EXISTS (SELECT 1 FROM pipelines p WHERE p.id = pipeline_id
                 AND is_account_member(p.account_id, 'owner')));

-- Only the owner can remove another member from the account.
CREATE OR REPLACE FUNCTION public.guard_member_removal()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND auth.uid() <> OLD.user_id
     AND NEW.account_id IS DISTINCT FROM OLD.account_id
     AND NOT is_account_member(OLD.account_id, 'owner') THEN
    RAISE EXCEPTION 'Only the owner can remove members' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS aa_guard_member_removal ON profiles;
CREATE TRIGGER aa_guard_member_removal BEFORE UPDATE OF account_id ON profiles
  FOR EACH ROW EXECUTE FUNCTION guard_member_removal();

-- Chat files: agents only see files from their own chats (or their uploads);
-- a file already used in a message can only be deleted by the owner.
DROP POLICY IF EXISTS chat_media_lead_scope ON storage.objects;
CREATE POLICY chat_media_lead_scope ON storage.objects AS RESTRICTIVE FOR SELECT TO authenticated
  USING (bucket_id <> 'chat-media'
    OR owner_id = auth.uid()::text
    OR EXISTS (SELECT 1 FROM public.profiles p WHERE p.user_id = auth.uid()
               AND p.account_role IN ('owner','admin'))
    OR EXISTS (SELECT 1 FROM public.messages m WHERE position(objects.name IN m.media_url) > 0));
DROP POLICY IF EXISTS chat_media_owner_delete ON storage.objects;
CREATE POLICY chat_media_owner_delete ON storage.objects AS RESTRICTIVE FOR DELETE TO authenticated
  USING (bucket_id <> 'chat-media'
    OR EXISTS (SELECT 1 FROM public.profiles p WHERE p.user_id = auth.uid() AND p.account_role = 'owner')
    OR (owner_id = auth.uid()::text
        AND NOT EXISTS (SELECT 1 FROM public.messages m WHERE position(objects.name IN m.media_url) > 0)));

-- ---------- auto-archive --------------------------------------------
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS unarchived_at TIMESTAMPTZ;

-- Runs as the caller, so RLS limits it to chats the caller can see.
CREATE OR REPLACE FUNCTION public.archive_stale_conversations()
RETURNS INTEGER LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE n INTEGER;
BEGIN
  UPDATE conversations SET archived_at = now()
   WHERE archived_at IS NULL
     AND GREATEST(COALESCE(last_message_at, created_at), unarchived_at) < now() - INTERVAL '30 days';
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

-- Any new message brings the chat back.
CREATE OR REPLACE FUNCTION public.unarchive_on_message()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE conversations SET archived_at = NULL, unarchived_at = now()
   WHERE id = NEW.conversation_id AND archived_at IS NOT NULL;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS unarchive_on_message ON messages;
CREATE TRIGGER unarchive_on_message AFTER INSERT ON messages
  FOR EACH ROW EXECUTE FUNCTION unarchive_on_message();

-- ---------- follow-ups ----------------------------------------------
CREATE TABLE IF NOT EXISTS follow_ups (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL,  -- rows are removed with their conversation
  conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL CHECK (btrim(purpose) <> ''),
  due_date DATE NOT NULL,
  step_day INTEGER CHECK (step_day IN (1,3,5,7,9,15,30)),  -- NULL = customer's date
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','done','cancelled')),
  created_by UUID DEFAULT auth.uid(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS follow_ups_due ON follow_ups(account_id, status, due_date);
ALTER TABLE follow_ups ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS follow_ups_all ON follow_ups;
-- The sub-select is itself filtered by RLS, so agents get only their leads.
CREATE POLICY follow_ups_all ON follow_ups FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM conversations c WHERE c.id = conversation_id
                 AND c.account_id = follow_ups.account_id AND is_account_member(c.account_id, 'agent')))
  WITH CHECK (EXISTS (SELECT 1 FROM conversations c WHERE c.id = conversation_id
                 AND c.account_id = follow_ups.account_id AND is_account_member(c.account_id, 'agent')));
DROP POLICY IF EXISTS owner_delete ON follow_ups;
CREATE POLICY owner_delete ON follow_ups AS RESTRICTIVE FOR DELETE TO authenticated
  USING (is_account_member(account_id, 'owner'));
GRANT SELECT, INSERT, UPDATE, DELETE ON follow_ups TO authenticated, service_role;

-- ---------- contact card defaults + Web Push ------------------------
CREATE TABLE IF NOT EXISTS user_contact_cards (
  user_id UUID PRIMARY KEY DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  phone TEXT NOT NULL
);
ALTER TABLE user_contact_cards ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS own_card ON user_contact_cards;
CREATE POLICY own_card ON user_contact_cards FOR ALL TO authenticated
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
GRANT SELECT, INSERT, UPDATE ON user_contact_cards TO authenticated;
GRANT ALL ON user_contact_cards TO service_role;

CREATE TABLE IF NOT EXISTS push_subscriptions (
  endpoint TEXT PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  subscription JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE push_subscriptions ENABLE ROW LEVEL SECURITY;  -- server only
GRANT ALL ON push_subscriptions TO service_role;
