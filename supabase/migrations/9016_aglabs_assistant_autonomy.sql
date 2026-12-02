-- ============================================================
-- AG LABS 9016 — Tom acts on his own for internal actions (#47)
-- ============================================================
-- Level 3 of autonomy, as decided by Antonio: with autonomy 'internal'
-- the assistant applies notes and deal stage moves by itself. Customer
-- messages, flows, automations and templates always wait for a click.
-- Every applied card stays recorded in aglabs_assistant_actions with
-- what is needed to undo it, and aglabs_undo_assistant_action reverts
-- it once: a note is removed, a deal goes back to its stage only while
-- it is still open and untouched since Tom's move (deals.updated_at,
-- stamped by its set_updated_at trigger, is recorded as the revision).
-- ============================================================

ALTER TABLE aglabs_assistant
  ADD COLUMN IF NOT EXISTS autonomy TEXT NOT NULL DEFAULT 'internal';
ALTER TABLE aglabs_assistant DROP CONSTRAINT IF EXISTS aglabs_assistant_autonomy_check;
ALTER TABLE aglabs_assistant
  ADD CONSTRAINT aglabs_assistant_autonomy_check CHECK (autonomy IN ('ask', 'internal'));

ALTER TABLE aglabs_assistant_actions ADD COLUMN IF NOT EXISTS undo JSONB;
ALTER TABLE aglabs_assistant_actions DROP CONSTRAINT IF EXISTS aglabs_assistant_actions_kind_check;
ALTER TABLE aglabs_assistant_actions
  ADD CONSTRAINT aglabs_assistant_actions_kind_check
  CHECK (kind IN ('quick_reply', 'automation', 'note', 'flow', 'stage'));
ALTER TABLE aglabs_assistant_actions DROP CONSTRAINT IF EXISTS aglabs_assistant_actions_status_check;
ALTER TABLE aglabs_assistant_actions
  ADD CONSTRAINT aglabs_assistant_actions_status_check CHECK (status IN ('running', 'done', 'undone'));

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
  v_note_id UUID;
  v_from_stage UUID;
  v_pipeline UUID;
  v_revision TIMESTAMPTZ;
  v_undo JSONB;
BEGIN
  IF p_kind NOT IN ('quick_reply', 'automation', 'note', 'flow', 'stage') THEN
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
    RETURN jsonb_build_object('href', v_prior.href, 'repeated', true, 'undone', v_prior.status = 'undone');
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
    VALUES ((p_item->>'contact_id')::uuid, p_account_id, p_user_id, p_item->>'note_text')
    RETURNING id INTO v_note_id;
    v_undo := jsonb_build_object('note_id', v_note_id);
    SELECT id INTO v_conversation FROM conversations
    WHERE contact_id = (p_item->>'contact_id')::uuid AND account_id = p_account_id
    ORDER BY last_message_at DESC NULLS LAST
    LIMIT 1;
    v_href := CASE WHEN v_conversation IS NULL THEN '/contacts' ELSE '/inbox?c=' || v_conversation END;
  ELSIF p_kind = 'stage' THEN
    -- An open deal of this account, moved to a stage of its own pipeline.
    SELECT stage_id, pipeline_id INTO v_from_stage, v_pipeline
    FROM deals
    WHERE id = (p_item->>'deal_id')::uuid AND account_id = p_account_id AND status = 'open'
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'deal not in account';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pipeline_stages WHERE id = (p_item->>'stage_id')::uuid AND pipeline_id = v_pipeline
    ) THEN
      RAISE EXCEPTION 'stage not in pipeline';
    END IF;
    UPDATE deals SET stage_id = (p_item->>'stage_id')::uuid WHERE id = (p_item->>'deal_id')::uuid
    RETURNING updated_at INTO v_revision;
    -- The revision is the row's updated_at right after this move: any
    -- later change by the team (other stage, back again, won, lost,
    -- edited) stamps a new one.
    v_undo := jsonb_build_object(
      'deal_id', p_item->>'deal_id', 'from_stage_id', v_from_stage, 'to_stage_id', p_item->>'stage_id',
      'revision', v_revision
    );
    v_href := '/pipelines';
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
  SET status = 'done', href = v_href, undo = v_undo, updated_at = NOW()
  WHERE id = p_id;

  RETURN jsonb_build_object('href', v_href);
END;
$$;

REVOKE ALL ON FUNCTION aglabs_apply_assistant_action(UUID, UUID, UUID, TEXT, JSONB, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION aglabs_apply_assistant_action(UUID, UUID, UUID, TEXT, JSONB, JSONB) TO service_role;

CREATE OR REPLACE FUNCTION aglabs_undo_assistant_action(
  p_id UUID,
  p_account_id UUID
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v aglabs_assistant_actions%ROWTYPE;
BEGIN
  SELECT * INTO v FROM aglabs_assistant_actions
  WHERE id = p_id AND account_id = p_account_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'not_found');
  END IF;
  IF v.status = 'undone' THEN
    RETURN jsonb_build_object('undone', true, 'repeated', true);
  END IF;
  IF v.status <> 'done' OR v.undo IS NULL OR v.kind NOT IN ('note', 'stage') THEN
    RETURN jsonb_build_object('error', 'not_undoable');
  END IF;

  IF v.kind = 'note' THEN
    DELETE FROM contact_notes
    WHERE id = (v.undo->>'note_id')::uuid AND account_id = p_account_id;
  ELSE
    -- Only an open deal nobody touched since Tom's move: same stage and
    -- the same revision. Moved and moved back, won, lost or edited since
    -- means the team decided after Tom, and that decision stays.
    UPDATE deals SET stage_id = (v.undo->>'from_stage_id')::uuid
    WHERE id = (v.undo->>'deal_id')::uuid
      AND account_id = p_account_id
      AND status = 'open'
      AND stage_id = (v.undo->>'to_stage_id')::uuid
      AND v.undo ? 'revision'
      AND updated_at = (v.undo->>'revision')::timestamptz;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('error', 'changed');
    END IF;
  END IF;

  UPDATE aglabs_assistant_actions SET status = 'undone', updated_at = NOW() WHERE id = p_id;
  RETURN jsonb_build_object('undone', true);
END;
$$;

REVOKE ALL ON FUNCTION aglabs_undo_assistant_action(UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION aglabs_undo_assistant_action(UUID, UUID) TO service_role;
