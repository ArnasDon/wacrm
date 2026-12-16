ALTER TABLE public.conversations
  ADD COLUMN snoozed_until timestamptz,
  ADD COLUMN last_inbox_sender text CHECK (last_inbox_sender IN ('customer', 'agent', 'bot')),
  ADD COLUMN last_inbox_message_at timestamptz,
  ADD COLUMN last_inbox_message_id uuid;

CREATE INDEX conversations_next_snooze
  ON public.conversations(snoozed_until) WHERE status = 'pending' AND snoozed_until IS NOT NULL;

CREATE FUNCTION public.clear_inactive_conversation_snooze() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.status <> 'pending' THEN NEW.snoozed_until := NULL; END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER clear_inactive_conversation_snooze
  BEFORE UPDATE OF status, snoozed_until ON public.conversations
  FOR EACH ROW EXECUTE FUNCTION public.clear_inactive_conversation_snooze();

CREATE FUNCTION public.reopen_due_conversations() RETURNS bigint
LANGUAGE sql SET search_path = '' AS $$
  WITH reopened AS (
    UPDATE public.conversations SET status = 'open', snoozed_until = NULL, updated_at = now()
    WHERE status = 'pending' AND snoozed_until <= now()
    RETURNING id
  ) SELECT count(*) FROM reopened;
$$;

CREATE FUNCTION public.update_inbox_message_direction() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.content_type = 'call' OR NEW.sender_type IS NULL THEN RETURN NEW; END IF;
  UPDATE public.conversations
    SET last_inbox_message_at = NEW.created_at, last_inbox_message_id = NEW.id, last_inbox_sender = NEW.sender_type
  WHERE id = NEW.conversation_id AND (last_inbox_message_at IS NULL
    OR (last_inbox_message_at, last_inbox_message_id) < (NEW.created_at, NEW.id));
  RETURN NEW;
END;
$$;

CREATE TRIGGER update_inbox_message_direction
  AFTER INSERT ON public.messages FOR EACH ROW EXECUTE FUNCTION public.update_inbox_message_direction();

WITH recent AS (
  SELECT DISTINCT ON (conversation_id) id, conversation_id, created_at, sender_type
  FROM public.messages WHERE content_type <> 'call'
  ORDER BY conversation_id, created_at DESC, id DESC
)
UPDATE public.conversations c
SET last_inbox_message_at = recent.created_at, last_inbox_message_id = recent.id, last_inbox_sender = recent.sender_type
FROM recent WHERE c.id = recent.conversation_id AND (c.last_inbox_message_at IS NULL
  OR (c.last_inbox_message_at, c.last_inbox_message_id) < (recent.created_at, recent.id));

REVOKE ALL ON FUNCTION public.reopen_due_conversations() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reopen_due_conversations() TO service_role;
REVOKE ALL ON FUNCTION public.update_inbox_message_direction() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.clear_inactive_conversation_snooze() FROM PUBLIC, anon, authenticated;
