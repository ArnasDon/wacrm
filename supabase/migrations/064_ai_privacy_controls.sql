-- Browser clients can observe activation but do not need the encrypted
-- integration credentials. Owner integration changes and administrator
-- policy changes go through the server.
REVOKE ALL ON public.ai_configs FROM PUBLIC, anon, authenticated;
GRANT SELECT (id, account_id, is_active, auto_reply_enabled) ON public.ai_configs TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_configs TO service_role;

CREATE INDEX IF NOT EXISTS ai_contact_memory_expiry ON public.ai_contact_memory(expires_at) WHERE value IS NOT NULL;

CREATE OR REPLACE FUNCTION public.refresh_ai_memory_on_interaction() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.content_type = 'call' OR NEW.sender_type NOT IN ('customer', 'agent') THEN RETURN NEW; END IF;
  UPDATE public.ai_contact_memory memory
    SET expires_at = GREATEST(memory.expires_at, NEW.created_at + make_interval(days => cfg.commercial_memory_days))
    FROM public.conversations c JOIN public.ai_configs cfg ON cfg.account_id = c.account_id
    WHERE c.id = NEW.conversation_id AND memory.account_id = c.account_id AND memory.contact_id = c.contact_id
      AND memory.value IS NOT NULL AND memory.expires_at > now();
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.refresh_ai_memory_on_interaction() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS refresh_ai_memory_on_interaction ON public.messages;
CREATE TRIGGER refresh_ai_memory_on_interaction AFTER INSERT ON public.messages
  FOR EACH ROW EXECUTE FUNCTION public.refresh_ai_memory_on_interaction();

CREATE OR REPLACE FUNCTION public.prune_expired_ai_memory() RETURNS void
LANGUAGE sql SET search_path = '' AS $$
  DELETE FROM public.ai_contact_memory
  WHERE (account_id, contact_id, kind) IN (
    SELECT account_id, contact_id, kind FROM public.ai_contact_memory
      WHERE value IS NOT NULL AND expires_at <= now() ORDER BY expires_at LIMIT 500
      FOR UPDATE SKIP LOCKED
  )
$$;
REVOKE EXECUTE ON FUNCTION public.prune_expired_ai_memory() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prune_expired_ai_memory() TO service_role;
