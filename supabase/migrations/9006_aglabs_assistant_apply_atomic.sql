-- ============================================================
-- AG LABS 9006 — apply an assistant card in one transaction (#38)
-- ============================================================
-- Creating the item (quick reply, or automation with its steps) and
-- recording the card as applied happen together: either all of it is
-- saved or nothing is. A second call with the same card id waits for
-- the first to finish and returns its result, so a card never creates
-- twice and never stays stuck half-applied.
-- Called only by the server (service role), after validation in the app.
-- ============================================================

CREATE OR REPLACE FUNCTION aglabs_apply_assistant_action(
  p_id UUID,
  p_account_id UUID,
  p_user_id UUID,
  p_kind TEXT,
  p_item JSONB,
  p_steps JSONB DEFAULT '[]'::jsonb
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_inserted INT;
  v_prior aglabs_assistant_actions%ROWTYPE;
  v_automation_id UUID;
  v_href TEXT;
BEGIN
  IF p_kind NOT IN ('quick_reply', 'automation') THEN
    RAISE EXCEPTION 'invalid kind %', p_kind;
  END IF;

  -- Claim the card. A concurrent call with the same id blocks here
  -- until the first transaction ends.
  INSERT INTO aglabs_assistant_actions (id, account_id, user_id, kind, status)
  VALUES (p_id, p_account_id, p_user_id, p_kind, 'running')
  ON CONFLICT (id) DO NOTHING;
  GET DIAGNOSTICS v_inserted = ROW_COUNT;

  IF v_inserted = 0 THEN
    SELECT * INTO v_prior FROM aglabs_assistant_actions WHERE id = p_id;
    IF v_prior.account_id IS DISTINCT FROM p_account_id THEN
      RETURN jsonb_build_object('error', 'invalid_action');
    END IF;
    RETURN jsonb_build_object('href', v_prior.href, 'repeated', true);
  END IF;

  IF p_kind = 'quick_reply' THEN
    INSERT INTO quick_replies (account_id, user_id, title, kind, content_text)
    VALUES (p_account_id, p_user_id, p_item->>'title', 'text', p_item->>'content_text');
    v_href := '/settings?tab=quick-replies';
  ELSE
    INSERT INTO automations (user_id, account_id, name, description, trigger_type, trigger_config, is_active)
    VALUES (
      p_user_id, p_account_id, p_item->>'name', NULLIF(p_item->>'description', ''),
      p_item->>'trigger_type', COALESCE(p_item->'trigger_config', '{}'::jsonb), false
    )
    RETURNING id INTO v_automation_id;

    INSERT INTO automation_steps (id, automation_id, parent_step_id, branch, step_type, step_config, position)
    SELECT
      (s->>'id')::uuid, v_automation_id, NULLIF(s->>'parent_step_id', '')::uuid,
      NULLIF(s->>'branch', ''), s->>'step_type', COALESCE(s->'step_config', '{}'::jsonb),
      (s->>'position')::int
    FROM jsonb_array_elements(p_steps) AS s;

    v_href := '/automations/' || v_automation_id || '/edit';
  END IF;

  UPDATE aglabs_assistant_actions
  SET status = 'done', href = v_href, updated_at = NOW()
  WHERE id = p_id;

  RETURN jsonb_build_object('href', v_href);
END;
$$;

REVOKE ALL ON FUNCTION aglabs_apply_assistant_action(UUID, UUID, UUID, TEXT, JSONB, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION aglabs_apply_assistant_action(UUID, UUID, UUID, TEXT, JSONB, JSONB) TO service_role;
