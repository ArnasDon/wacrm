-- AG LABS: numbers of the customer-service agent (Atendimento) for the
-- last days: conversations it answered, how many it handled without the
-- team and how many it handed off. Upstream records a handoff only as
-- conversations.ai_handoff_summary, with no time, so a trigger stamps it.

ALTER TABLE public.conversations
  ADD COLUMN IF NOT EXISTS aglabs_handed_off_at timestamptz;

CREATE OR REPLACE FUNCTION public.aglabs_stamp_handoff()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  IF NEW.ai_handoff_summary IS NOT NULL
     AND NEW.ai_handoff_summary IS DISTINCT FROM OLD.ai_handoff_summary THEN
    NEW.aglabs_handed_off_at := now();
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS aglabs_stamp_handoff ON public.conversations;
CREATE TRIGGER aglabs_stamp_handoff
  BEFORE UPDATE OF ai_handoff_summary ON public.conversations
  FOR EACH ROW EXECUTE FUNCTION public.aglabs_stamp_handoff();

-- Handoffs before this migration: their last update is the best guess.
UPDATE public.conversations
SET aglabs_handed_off_at = coalesce(updated_at, created_at)
WHERE ai_handoff_summary IS NOT NULL AND aglabs_handed_off_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_conversations_account_handed_off
  ON public.conversations (account_id, aglabs_handed_off_at)
  WHERE aglabs_handed_off_at IS NOT NULL;

-- RLS applies (SECURITY INVOKER): a member sees only their account.
CREATE OR REPLACE FUNCTION public.aglabs_agent_stats(
  p_account_id uuid,
  p_since timestamptz
) RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  WITH answered AS (
    SELECT DISTINCT m.conversation_id AS id
    FROM public.messages m
    JOIN public.conversations c ON c.id = m.conversation_id
    WHERE c.account_id = p_account_id
      AND m.ai_generated
      AND m.status IS DISTINCT FROM 'failed'
      AND m.created_at >= p_since
  ), handed AS (
    SELECT c.id
    FROM public.conversations c
    WHERE c.account_id = p_account_id
      AND c.aglabs_handed_off_at >= p_since
  ), attended AS (
    SELECT id FROM answered UNION SELECT id FROM handed
  ), team AS (
    SELECT DISTINCT m.conversation_id AS id
    FROM public.messages m
    JOIN attended a ON a.id = m.conversation_id
    WHERE m.sender_type = 'agent'
      AND NOT m.ai_generated
      AND m.created_at >= p_since
  )
  SELECT jsonb_build_object(
    'conversations', (SELECT count(*) FROM attended),
    'handedOff', (SELECT count(*) FROM handed),
    'withoutTeam', (
      SELECT count(*) FROM attended a
      WHERE NOT EXISTS (SELECT 1 FROM handed h WHERE h.id = a.id)
        AND NOT EXISTS (SELECT 1 FROM team t WHERE t.id = a.id)
    )
  );
$$;

REVOKE ALL ON FUNCTION public.aglabs_agent_stats(uuid, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.aglabs_agent_stats(uuid, timestamptz) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.aglabs_stamp_handoff() FROM PUBLIC, anon, authenticated;
