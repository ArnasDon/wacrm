-- ============================================================
-- AG LABS 9015 — the assistant saves menu flows as drafts (#57)
-- ============================================================
-- A flow card creates one inactive, manual flow with its nodes in the
-- same transaction that records the card (see 9006): all or nothing,
-- and a repeated click returns the first result. Node types are limited
-- to a button menu with replies, end and handoff.
-- ============================================================

ALTER TABLE aglabs_assistant_actions DROP CONSTRAINT IF EXISTS aglabs_assistant_actions_kind_check;
ALTER TABLE aglabs_assistant_actions
  ADD CONSTRAINT aglabs_assistant_actions_kind_check CHECK (kind IN ('quick_reply', 'automation', 'note', 'flow'));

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
  v_conversation UUID;
  v_flow_id UUID;
BEGIN
  IF p_kind NOT IN ('quick_reply', 'automation', 'note', 'flow') THEN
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
  ELSIF p_kind = 'note' THEN
    -- Service role skips RLS: the contact must belong to this account.
    IF NOT EXISTS (
      SELECT 1 FROM contacts WHERE id = (p_item->>'contact_id')::uuid AND account_id = p_account_id
    ) THEN
      RAISE EXCEPTION 'contact not in account';
    END IF;
    INSERT INTO contact_notes (contact_id, account_id, user_id, note_text)
    VALUES ((p_item->>'contact_id')::uuid, p_account_id, p_user_id, p_item->>'note_text');
    SELECT id INTO v_conversation FROM conversations
    WHERE contact_id = (p_item->>'contact_id')::uuid AND account_id = p_account_id
    ORDER BY last_message_at DESC NULLS LAST
    LIMIT 1;
    v_href := CASE WHEN v_conversation IS NULL THEN '/contacts' ELSE '/inbox?c=' || v_conversation END;
  ELSIF p_kind = 'flow' THEN
    -- Always a manual draft: the chat never activates or targets a flow.
    IF EXISTS (
      SELECT 1 FROM jsonb_array_elements(p_steps) AS s
      WHERE s->>'node_type' NOT IN ('start', 'send_buttons', 'send_message', 'handoff', 'end')
    ) OR jsonb_array_length(p_steps) NOT BETWEEN 3 AND 8 THEN
      RAISE EXCEPTION 'invalid flow draft';
    END IF;
    INSERT INTO flows (user_id, account_id, name, status, trigger_type, trigger_config, entry_node_id)
    VALUES (p_user_id, p_account_id, p_item->>'name', 'draft', 'manual', '{}'::jsonb, p_item->>'entry_node_id')
    RETURNING id INTO v_flow_id;

    INSERT INTO flow_nodes (flow_id, node_key, node_type, config)
    SELECT v_flow_id, s->>'node_key', s->>'node_type', COALESCE(s->'config', '{}'::jsonb)
    FROM jsonb_array_elements(p_steps) AS s;

    v_href := '/flows/' || v_flow_id;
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
