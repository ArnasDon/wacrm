ALTER TABLE public.call_workspace_settings
  ADD COLUMN transcription_enabled boolean NOT NULL DEFAULT false;

CREATE TABLE public.call_transcription_consents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.accounts ON DELETE CASCADE,
  contact_id uuid NOT NULL REFERENCES public.contacts ON DELETE CASCADE,
  granted boolean NOT NULL,
  evidence_source text NOT NULL CHECK (char_length(evidence_source) BETWEEN 1 AND 100),
  evidence_reference text NOT NULL CHECK (char_length(evidence_reference) BETWEEN 1 AND 250),
  purpose text NOT NULL CHECK (char_length(purpose) BETWEEN 1 AND 250),
  recorded_by uuid REFERENCES auth.users ON DELETE SET NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  valid_until timestamptz
);
CREATE INDEX call_transcription_consent_latest
  ON public.call_transcription_consents(account_id, contact_id, recorded_at DESC, id DESC);

CREATE TABLE public.call_transcripts (
  call_session_id uuid PRIMARY KEY REFERENCES public.call_sessions ON DELETE CASCADE,
  account_id uuid NOT NULL REFERENCES public.accounts ON DELETE CASCADE,
  consent_id uuid NOT NULL REFERENCES public.call_transcription_consents ON DELETE CASCADE,
  state text NOT NULL DEFAULT 'processing' CHECK (state IN ('processing','available','partial','unavailable','deleted')),
  transcript_text text,
  summary_text text,
  media_id text,
  media_digest text,
  summary_state text NOT NULL DEFAULT 'idle' CHECK (summary_state IN ('idle','pending','available','failed')),
  received_at timestamptz,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  attempts integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);
CREATE INDEX call_transcripts_processing ON public.call_transcripts(next_attempt_at)
 WHERE state = 'processing' OR summary_state = 'pending';

ALTER TABLE public.call_transcription_consents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.call_transcripts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.call_transcription_consents, public.call_transcripts FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.call_transcription_consents, public.call_transcripts TO service_role;

-- Deleting a contact removes its calls and their transcripts with it, so it
-- takes the permission to delete transcripts. Jobs without a user, such as
-- closing an account, are not affected.
CREATE FUNCTION public.protect_contact_transcripts() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.has_account_permission(OLD.account_id, 'transcripts.delete')
    AND EXISTS (
      SELECT 1 FROM public.call_sessions s JOIN public.call_transcripts t ON t.call_session_id = s.id
      WHERE s.contact_id = OLD.id AND s.account_id = OLD.account_id AND t.state <> 'deleted' AND t.transcript_text IS NOT NULL
    )
  THEN RAISE EXCEPTION 'This contact has call transcripts you cannot delete' USING ERRCODE = '42501'; END IF;
  RETURN OLD;
END
$$;
REVOKE ALL ON FUNCTION public.protect_contact_transcripts() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER protect_contact_transcripts BEFORE DELETE ON public.contacts
  FOR EACH ROW EXECUTE FUNCTION public.protect_contact_transcripts();

CREATE FUNCTION public.opt_in_call_transcription(p_account uuid, p_call uuid, p_contact uuid)
RETURNS text LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE consent public.call_transcription_consents;
BEGIN
  PERFORM 1 FROM public.contacts WHERE id = p_contact AND account_id = p_account FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS (
    SELECT 1 FROM public.call_sessions s JOIN public.call_workspace_settings w
      ON w.account_id = s.account_id AND w.phone_number_id = s.phone_number_id
    WHERE s.id = p_call AND s.account_id = p_account AND s.contact_id = p_contact
      AND w.transcription_enabled AND NOT s.transcription_skipped AND s.status = 'claimed'
  ) THEN RETURN NULL; END IF;
  SELECT * INTO consent FROM public.call_transcription_consents
  WHERE account_id = p_account AND contact_id = p_contact
  ORDER BY recorded_at DESC, id DESC LIMIT 1;
  IF consent.granted IS NOT TRUE OR consent.valid_until <= now() THEN RETURN NULL; END IF;
  INSERT INTO public.call_transcripts(call_session_id, account_id, consent_id)
    VALUES (p_call, p_account, consent.id) ON CONFLICT DO NOTHING;
  RETURN consent.purpose;
END
$$;

CREATE FUNCTION public.record_call_transcription_consent(
  p_account uuid, p_contact uuid, p_actor uuid, p_granted boolean,
  p_source text, p_reference text, p_purpose text, p_valid_until timestamptz
) RETURNS uuid LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE new_id uuid;
BEGIN
  PERFORM 1 FROM public.contacts WHERE id = p_contact AND account_id = p_account FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  INSERT INTO public.call_transcription_consents
    (account_id, contact_id, recorded_by, granted, evidence_source, evidence_reference, purpose, valid_until)
  VALUES (p_account, p_contact, p_actor, p_granted, p_source, p_reference, p_purpose, p_valid_until)
  RETURNING id INTO new_id;

  IF NOT p_granted THEN
    UPDATE public.call_transcripts t SET state = 'unavailable', summary_state = 'idle',
      media_id = NULL, media_digest = NULL
    FROM public.call_sessions s
    -- Also when the call just ended and Meta has not delivered the text yet.
    WHERE s.id = t.call_session_id AND s.account_id = p_account AND s.contact_id = p_contact
      AND t.state = 'processing';
  END IF;
  RETURN new_id;
END
$$;

REVOKE EXECUTE ON FUNCTION public.opt_in_call_transcription(uuid,uuid,uuid),
  public.record_call_transcription_consent(uuid,uuid,uuid,boolean,text,text,text,timestamptz)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.opt_in_call_transcription(uuid,uuid,uuid),
  public.record_call_transcription_consent(uuid,uuid,uuid,boolean,text,text,text,timestamptz)
  TO service_role;
