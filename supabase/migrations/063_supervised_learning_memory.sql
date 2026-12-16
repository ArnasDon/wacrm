ALTER TABLE public.ai_configs
  ADD COLUMN IF NOT EXISTS commercial_memory_days integer NOT NULL DEFAULT 180
  CHECK (commercial_memory_days BETWEEN 1 AND 365);

-- Composite FKs make even a service-role programming error fail closed.
CREATE UNIQUE INDEX IF NOT EXISTS contacts_id_account_unique ON public.contacts(id, account_id);
CREATE UNIQUE INDEX IF NOT EXISTS conversations_id_account_unique ON public.conversations(id, account_id);

CREATE TABLE IF NOT EXISTS public.ai_contact_memory (
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  contact_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('name','product','interest','preference')),
  value text CHECK (char_length(value) BETWEEN 1 AND 120),
  source text NOT NULL CHECK (source IN ('customer_message','manual')),
  source_message_id text,
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (account_id, contact_id, kind),
  FOREIGN KEY (contact_id, account_id) REFERENCES public.contacts(id, account_id) ON DELETE CASCADE
);
GRANT SELECT ON public.ai_contact_memory TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_contact_memory TO service_role;
ALTER TABLE public.ai_contact_memory ENABLE ROW LEVEL SECURITY;
CREATE POLICY ai_contact_memory_read ON public.ai_contact_memory FOR SELECT TO authenticated USING (
  public.has_account_permission(account_id, 'contacts.read')
  AND value IS NOT NULL AND expires_at > now()
);

CREATE TABLE IF NOT EXISTS public.ai_learning_proposals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  conversation_id uuid NOT NULL,
  source text NOT NULL CHECK (source IN ('agent','gap','correction')),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 160),
  content text NOT NULL CHECK (char_length(content) <= 4000),
  proposed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','approved','rejected')),
  reviewed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  document_id uuid REFERENCES public.ai_knowledge_documents(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (conversation_id, account_id) REFERENCES public.conversations(id, account_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS ai_learning_proposals_pending
  ON public.ai_learning_proposals(account_id, state, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS ai_learning_proposals_one_automated_pending
  ON public.ai_learning_proposals(account_id, conversation_id, source)
  WHERE state = 'pending' AND source <> 'agent';
GRANT SELECT ON public.ai_learning_proposals TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_learning_proposals TO service_role;
ALTER TABLE public.ai_learning_proposals ENABLE ROW LEVEL SECURITY;
CREATE POLICY ai_learning_proposals_read ON public.ai_learning_proposals FOR SELECT TO authenticated USING (
  public.has_account_permission(account_id, 'learning.approve')
  OR (proposed_by = auth.uid() AND public.has_account_permission(account_id, 'learning.propose'))
);

-- Atomically publish the reviewed text and its lexical index. No pending
-- text is put in either knowledge table, and no external embedding call is
-- needed to complete approval.
CREATE OR REPLACE FUNCTION public.review_ai_learning(
  p_account uuid, p_proposal uuid, p_user uuid, p_approve boolean,
  p_title text, p_content text
) RETURNS boolean LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  proposal public.ai_learning_proposals%ROWTYPE;
  document uuid;
BEGIN
  SELECT * INTO proposal FROM public.ai_learning_proposals
    WHERE account_id = p_account AND id = p_proposal AND state = 'pending' FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS (
    SELECT 1 FROM public.profiles WHERE account_id = p_account AND user_id = p_user
      AND account_role::text IN ('owner','admin')
  ) THEN RETURN false; END IF;
  IF p_approve THEN
    IF char_length(trim(p_title)) NOT BETWEEN 1 AND 160
       OR char_length(trim(p_content)) NOT BETWEEN 1 AND 4000 THEN RETURN false; END IF;
    INSERT INTO public.ai_knowledge_documents(account_id, created_by, title, content)
      VALUES (p_account, p_user, p_title, p_content) RETURNING id INTO document;
    INSERT INTO public.ai_knowledge_chunks(account_id, document_id, chunk_index, content)
      VALUES (p_account, document, 0, p_content);
  END IF;
  UPDATE public.ai_learning_proposals SET
    state = CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END,
    title = CASE WHEN p_approve THEN p_title ELSE title END,
    content = CASE WHEN p_approve THEN p_content ELSE content END,
    reviewed_by = p_user, reviewed_at = now(), document_id = document
    WHERE id = proposal.id;
  RETURN true;
END;
$$;

-- Keep manual corrections and deletions sticky when the model learns a
-- value again. A conversation refreshes expiry only for live rows.
CREATE OR REPLACE FUNCTION public.remember_ai_contact(
  p_account uuid, p_contact uuid, p_message text, p_values jsonb, p_activity timestamptz
) RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  ttl integer;
  expiry timestamptz;
BEGIN
  SELECT commercial_memory_days INTO ttl FROM public.ai_configs WHERE account_id = p_account;
  expiry := LEAST(p_activity, now()) + make_interval(days => coalesce(ttl, 180));
  UPDATE public.ai_contact_memory SET expires_at = GREATEST(expires_at, expiry)
    WHERE account_id = p_account AND contact_id = p_contact AND value IS NOT NULL AND expires_at > now();
  INSERT INTO public.ai_contact_memory(account_id, contact_id, kind, value, source, source_message_id, expires_at)
    SELECT p_account, p_contact, item.key, item.value, 'customer_message', p_message, expiry
    FROM jsonb_each_text(p_values) AS item
    ON CONFLICT (account_id, contact_id, kind) DO UPDATE SET
      value = EXCLUDED.value, source_message_id = EXCLUDED.source_message_id,
      expires_at = EXCLUDED.expires_at, updated_at = now()
    WHERE ai_contact_memory.source = 'customer_message'
      AND ai_contact_memory.value IS NOT NULL;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.review_ai_learning(uuid, uuid, uuid, boolean, text, text),
  public.remember_ai_contact(uuid, uuid, text, jsonb, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.review_ai_learning(uuid, uuid, uuid, boolean, text, text),
  public.remember_ai_contact(uuid, uuid, text, jsonb, timestamptz) TO service_role;
