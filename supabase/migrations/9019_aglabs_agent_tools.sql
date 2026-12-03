-- AG LABS: tools of the customer-service agent (Atendimento). After its
-- turn the agent may open a deal for the customer and move it forward in
-- the Funil ('deals'), and fill in the contact's name, e-mail and tags
-- ('contact'). Both on by default; they only act while the agent answers
-- (auto-reply on, no person in the conversation).
--
-- aglabs_agent_deal opens or moves a deal in one transaction, so two
-- messages arriving together never open two deals for the same customer.
-- The agent never closes a deal: the last stage of a funil and the
-- won/lost status stay with the team. Server only (service role).

ALTER TABLE public.aglabs_assistant
  ADD COLUMN IF NOT EXISTS agent_tools text[] NOT NULL DEFAULT ARRAY['deals', 'contact'];
ALTER TABLE public.aglabs_assistant DROP CONSTRAINT IF EXISTS aglabs_assistant_agent_tools_check;
ALTER TABLE public.aglabs_assistant
  ADD CONSTRAINT aglabs_assistant_agent_tools_check
  CHECK (agent_tools <@ ARRAY['deals', 'contact']::text[]);

CREATE OR REPLACE FUNCTION public.aglabs_agent_deal(
  p_account_id uuid,
  p_user_id uuid,
  p_contact_id uuid,
  p_conversation_id uuid,
  p_action text,
  p_stage_id uuid,
  p_title text DEFAULT NULL,
  p_value numeric DEFAULT NULL,
  p_deal_id uuid DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_pipeline uuid;
  v_position int;
  v_last int;
  v_deal public.deals%ROWTYPE;
  v_from_position int;
  v_currency text;
  v_id uuid;
BEGIN
  IF p_action NOT IN ('create', 'move') THEN
    RAISE EXCEPTION 'invalid action %', p_action;
  END IF;

  -- Serializes the agent's turns for this customer.
  PERFORM 1 FROM public.contacts
  WHERE id = p_contact_id AND account_id = p_account_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('skipped', 'contact');
  END IF;

  SELECT s.pipeline_id, s.position INTO v_pipeline, v_position
  FROM public.pipeline_stages s
  JOIN public.pipelines p ON p.id = s.pipeline_id
  WHERE s.id = p_stage_id AND p.account_id = p_account_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('skipped', 'stage');
  END IF;
  SELECT max(position) INTO v_last FROM public.pipeline_stages WHERE pipeline_id = v_pipeline;
  IF v_position >= v_last
     AND (SELECT count(*) FROM public.pipeline_stages WHERE pipeline_id = v_pipeline) > 1 THEN
    RETURN jsonb_build_object('skipped', 'last_stage');
  END IF;

  IF p_action = 'create' THEN
    IF EXISTS (
      SELECT 1 FROM public.deals
      WHERE contact_id = p_contact_id AND account_id = p_account_id AND status = 'open'
    ) THEN
      RETURN jsonb_build_object('skipped', 'open_deal');
    END IF;
    IF coalesce(btrim(p_title), '') = '' THEN
      RETURN jsonb_build_object('skipped', 'title');
    END IF;
    SELECT default_currency INTO v_currency FROM public.accounts WHERE id = p_account_id;
    INSERT INTO public.deals (
      account_id, user_id, pipeline_id, stage_id, contact_id, conversation_id,
      title, value, currency, status
    ) VALUES (
      p_account_id, p_user_id, v_pipeline, p_stage_id, p_contact_id, p_conversation_id,
      left(btrim(p_title), 120), greatest(coalesce(p_value, 0), 0), coalesce(v_currency, 'BRL'), 'open'
    )
    RETURNING id INTO v_id;
    RETURN jsonb_build_object('deal_id', v_id, 'action', 'create');
  END IF;

  -- Move: the customer's open deal, forward in its own funil only.
  SELECT * INTO v_deal FROM public.deals
  WHERE id = p_deal_id AND contact_id = p_contact_id AND account_id = p_account_id AND status = 'open'
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('skipped', 'deal');
  END IF;
  IF v_deal.pipeline_id <> v_pipeline THEN
    RETURN jsonb_build_object('skipped', 'stage');
  END IF;
  SELECT position INTO v_from_position FROM public.pipeline_stages WHERE id = v_deal.stage_id;
  IF v_position <= coalesce(v_from_position, v_position) THEN
    RETURN jsonb_build_object('skipped', 'not_forward');
  END IF;
  UPDATE public.deals
  SET stage_id = p_stage_id,
      value = CASE WHEN value = 0 AND coalesce(p_value, 0) > 0 THEN p_value ELSE value END
  WHERE id = v_deal.id;
  RETURN jsonb_build_object('deal_id', v_deal.id, 'action', 'move');
END;
$$;

REVOKE ALL ON FUNCTION public.aglabs_agent_deal(uuid, uuid, uuid, uuid, text, uuid, text, numeric, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.aglabs_agent_deal(uuid, uuid, uuid, uuid, text, uuid, text, numeric, uuid)
  TO service_role;
