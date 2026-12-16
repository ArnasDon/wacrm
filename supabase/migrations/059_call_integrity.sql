-- Preserve the line which received the event, even if the company reconnects WhatsApp.
ALTER TABLE public.call_sessions
  ADD COLUMN phone_number_id text,
  ADD COLUMN outcome text CHECK (outcome IN ('accepted', 'missed', 'rejected', 'failed')),
  ADD COLUMN pre_accepted_at timestamptz,
  ADD COLUMN accept_started_at timestamptz,
  ADD COLUMN hangup_started_at timestamptz,
  -- Meta confirmed that the other party and the business are on the call.
  ADD COLUMN connected_at timestamptz,
  ADD COLUMN outgoing_sdp_answer text,
  -- Heartbeat of the browser holding the call.
  ADD COLUMN last_seen_at timestamptz;

UPDATE public.call_sessions AS s
SET phone_number_id = c.phone_number_id
FROM public.whatsapp_config AS c
WHERE c.account_id = s.account_id;

-- Finalize once with the call history in the same transaction. A terminate
-- arriving ahead of connect leaves a tombstone that a late offer cannot revive.
CREATE FUNCTION public.finish_whatsapp_call(
  p_account uuid, p_line text, p_call text, p_conversation uuid,
  p_contact uuid, p_duration integer, p_at timestamptz,
  p_signal text, p_direction text DEFAULT 'USER_INITIATED'
)
RETURNS uuid LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  s public.call_sessions;
  v_outcome text;
  v_message uuid;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.whatsapp_config
    WHERE account_id = p_account AND phone_number_id = p_line
  ) THEN RETURN NULL; END IF;
  IF p_conversation IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.conversations
    WHERE id = p_conversation AND account_id = p_account AND contact_id = p_contact
  ) THEN RETURN NULL; END IF;

  INSERT INTO public.call_sessions
    (account_id, phone_number_id, wa_call_id, conversation_id, contact_id,
     offer_sdp, status, expires_at, direction)
  VALUES (p_account, p_line, p_call, p_conversation, p_contact, '', 'ended', p_at, p_direction)
  ON CONFLICT (wa_call_id) DO NOTHING;

  SELECT * INTO s FROM public.call_sessions
  WHERE account_id = p_account AND phone_number_id = p_line AND wa_call_id = p_call
  FOR UPDATE;
  IF NOT FOUND OR s.outcome IS NOT NULL OR s.direction <> p_direction THEN RETURN NULL; END IF;

  v_outcome := CASE
    -- Meta also reports COMPLETED for calls nobody picked up. Only a
    -- duration or a confirmed connection proves that the call took place.
    WHEN p_duration > 0 OR s.connected_at IS NOT NULL THEN 'accepted'
    WHEN p_signal = 'rejected' OR s.end_reason IN ('rejected', 'rejected_by_agent') THEN 'rejected'
    WHEN s.direction = 'BUSINESS_INITIATED' THEN 'failed'
    ELSE 'missed'
  END;

  UPDATE public.call_sessions SET
    status = CASE WHEN v_outcome = 'rejected' THEN 'rejected'
                  WHEN v_outcome = 'failed' THEN 'failed' ELSE 'ended' END,
    outcome = v_outcome, ended_at = p_at,
    -- Keep the technical cause of a missed call for diagnosis.
    end_reason = CASE WHEN s.end_reason IN ('pre_accept_failed', 'accept_failed') THEN s.end_reason ELSE v_outcome END,
    duration_seconds = p_duration, offer_sdp = '', answer_sdp = NULL, outgoing_sdp_answer = NULL
  WHERE id = s.id;

  IF s.conversation_id IS NOT NULL THEN
    INSERT INTO public.messages
      (conversation_id, sender_type, sender_id, content_type, call_outcome,
       call_duration_seconds, message_id, status, created_at)
    VALUES (s.conversation_id,
      CASE WHEN s.direction = 'BUSINESS_INITIATED' THEN 'agent' ELSE 'customer' END,
      CASE WHEN s.direction = 'BUSINESS_INITIATED' THEN s.answered_by END,
      'call', v_outcome, p_duration, p_call, 'delivered', p_at)
    ON CONFLICT (message_id) WHERE content_type = 'call' DO NOTHING
    RETURNING id INTO v_message;

    IF v_message IS NOT NULL THEN
      UPDATE public.conversations SET
        last_message_text = CASE WHEN v_outcome = 'accepted' THEN
          '[call:accepted:' || p_duration::text || ']' ELSE '[call:' || v_outcome || ']' END,
        last_message_at = p_at, updated_at = now()
      WHERE id = s.conversation_id AND account_id = p_account
        AND (last_message_at IS NULL OR last_message_at <= p_at);
    END IF;
  END IF;
  RETURN s.id;
END
$$;

REVOKE ALL ON FUNCTION public.finish_whatsapp_call(uuid,text,text,uuid,uuid,integer,timestamptz,text,text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finish_whatsapp_call(uuid,text,text,uuid,uuid,integer,timestamptz,text,text)
  TO service_role;
