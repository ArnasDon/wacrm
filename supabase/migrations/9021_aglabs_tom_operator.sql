-- Explicit operator actions in Tom. Defaults preserve manual confirmation.
ALTER TABLE public.aglabs_assistant
  ADD COLUMN auto_send boolean NOT NULL DEFAULT false,
  ADD COLUMN auto_close_deal boolean NOT NULL DEFAULT false;

ALTER TABLE public.aglabs_assistant_actions DROP CONSTRAINT aglabs_assistant_actions_kind_check;
ALTER TABLE public.aglabs_assistant_actions ADD CONSTRAINT aglabs_assistant_actions_kind_check
  CHECK (kind IN ('quick_reply', 'automation', 'note', 'flow', 'stage', 'contact', 'contact_edit', 'deal', 'tag', 'send', 'deal_close'));

-- Atomic claim + internal mutation. The route checks the actor's current role.
CREATE FUNCTION public.aglabs_apply_tom_operation(
  p_id uuid, p_account_id uuid, p_user_id uuid, p_kind text, p_item jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  v_prior public.aglabs_assistant_actions%ROWTYPE;
  v_href text;
  v_id uuid;
  v_version timestamptz;
  v_status text;
  v_undo jsonb;
BEGIN
  IF p_kind NOT IN ('tag', 'deal_close') THEN RETURN '{"error":"invalid_action"}'::jsonb; END IF;
  INSERT INTO public.aglabs_assistant_actions(id, account_id, user_id, kind, status)
    VALUES (p_id, p_account_id, p_user_id, p_kind, 'running') ON CONFLICT (id) DO NOTHING;
  IF NOT FOUND THEN
    SELECT * INTO v_prior FROM public.aglabs_assistant_actions WHERE id = p_id AND account_id = p_account_id
      AND user_id = p_user_id AND kind = p_kind;
    IF NOT FOUND THEN RETURN '{"error":"invalid_action"}'::jsonb; END IF;
    RETURN jsonb_build_object('href', v_prior.href, 'undone', v_prior.status = 'undone');
  END IF;
  IF p_kind = 'tag' THEN
    IF coalesce(length(trim(p_item->>'name')), 0) NOT BETWEEN 1 AND 60 THEN
      DELETE FROM public.aglabs_assistant_actions WHERE id = p_id;
      RETURN '{"error":"invalid_action"}'::jsonb;
    END IF;
    -- Serializes concurrent Tom cards with the same name without imposing a
    -- unique constraint on legacy tags (which can already have duplicates).
    PERFORM pg_advisory_xact_lock(hashtextextended(p_account_id::text || ':' || lower(trim(p_item->>'name')), 0));
    SELECT id INTO v_id FROM public.tags WHERE account_id = p_account_id
      AND lower(trim(name)) = lower(trim(p_item->>'name')) ORDER BY created_at, id LIMIT 1;
    IF v_id IS NULL THEN
      INSERT INTO public.tags(account_id, user_id, name) VALUES (p_account_id, p_user_id, trim(p_item->>'name'));
    END IF;
    v_href := '/settings?tab=fields';
  ELSE
    v_status := p_item->>'status';
    IF v_status IS NULL OR v_status NOT IN ('won', 'lost') THEN
      DELETE FROM public.aglabs_assistant_actions WHERE id = p_id;
      RETURN '{"error":"invalid_action"}'::jsonb;
    END IF;
    UPDATE public.deals SET status = v_status, updated_at = clock_timestamp()
      WHERE id = (p_item->>'dealId')::uuid AND account_id = p_account_id
        AND status = 'open' AND updated_at = (p_item->>'version')::timestamptz
      RETURNING updated_at INTO v_version;
    IF NOT FOUND THEN
      DELETE FROM public.aglabs_assistant_actions WHERE id = p_id;
      RETURN '{"error":"changed"}'::jsonb;
    END IF;
    v_undo := jsonb_build_object('dealId', p_item->>'dealId', 'version', v_version, 'status', v_status);
    v_href := '/pipelines';
  END IF;
  UPDATE public.aglabs_assistant_actions SET status = 'done', href = v_href, undo = v_undo, updated_at = now() WHERE id = p_id;
  RETURN jsonb_build_object('href', v_href);
END;
$$;
REVOKE ALL ON FUNCTION public.aglabs_apply_tom_operation(uuid,uuid,uuid,text,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.aglabs_apply_tom_operation(uuid,uuid,uuid,text,jsonb) TO service_role;

CREATE FUNCTION public.aglabs_undo_tom_closure(p_id uuid, p_account_id uuid, p_user_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE v public.aglabs_assistant_actions%ROWTYPE;
BEGIN
  SELECT * INTO v FROM public.aglabs_assistant_actions WHERE id = p_id AND account_id = p_account_id
    AND user_id = p_user_id AND kind = 'deal_close' FOR UPDATE;
  IF NOT FOUND THEN RETURN '{"error":"invalid_action"}'::jsonb; END IF;
  IF v.status = 'undone' THEN RETURN '{"undone":true}'::jsonb; END IF;
  IF v.status <> 'done' THEN RETURN '{"error":"invalid_action"}'::jsonb; END IF;
  UPDATE public.deals SET status = 'open', updated_at = clock_timestamp() WHERE account_id = p_account_id
    AND id = (v.undo->>'dealId')::uuid AND updated_at = (v.undo->>'version')::timestamptz AND status = v.undo->>'status';
  IF NOT FOUND THEN RETURN '{"error":"changed"}'::jsonb; END IF;
  UPDATE public.aglabs_assistant_actions SET status = 'undone', updated_at = now() WHERE id = p_id;
  RETURN '{"undone":true}'::jsonb;
END;
$$;
REVOKE ALL ON FUNCTION public.aglabs_undo_tom_closure(uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.aglabs_undo_tom_closure(uuid,uuid,uuid) TO service_role;
