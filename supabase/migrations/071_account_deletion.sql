CREATE OR REPLACE FUNCTION public.delete_account(
  p_account_id UUID,
  p_owner_user_id UUID
) RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_owner_user_id UUID;
  v_member_user_id UUID;
  v_detached INTEGER := 0;
  v_table TEXT;
BEGIN
  IF p_account_id IS NULL OR p_owner_user_id IS NULL THEN
    RAISE EXCEPTION 'Account and owner are required' USING ERRCODE = '22023';
  END IF;

  SELECT owner_user_id
  INTO v_owner_user_id
  FROM public.accounts
  WHERE id = p_account_id
  FOR UPDATE;

  IF v_owner_user_id IS NULL THEN
    RAISE EXCEPTION 'Account not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_owner_user_id <> p_owner_user_id THEN
    RAISE EXCEPTION 'Only the account owner can delete the account'
      USING ERRCODE = '42501';
  END IF;

  PERFORM 1
  FROM public.profiles
  WHERE user_id = p_owner_user_id
    AND account_id = p_account_id
    AND account_role = 'owner';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Only the account owner can delete the account'
      USING ERRCODE = '42501';
  END IF;

  FOR v_member_user_id IN
    SELECT user_id
    FROM public.profiles
    WHERE account_id = p_account_id
      AND user_id <> p_owner_user_id
    ORDER BY user_id
    FOR UPDATE
  LOOP
    PERFORM public.detach_member_to_personal_account(v_member_user_id, p_account_id);
    v_detached := v_detached + 1;
  END LOOP;

  FOREACH v_table IN ARRAY ARRAY[
    'contacts',
    'tags',
    'custom_fields',
    'contact_notes',
    'conversations',
    'whatsapp_config',
    'message_templates',
    'pipelines',
    'deals',
    'broadcasts',
    'automations',
    'automation_logs',
    'automation_pending_executions',
    'flows',
    'flow_runs',
    'quick_replies'
  ]
  LOOP
    EXECUTE format(
      'UPDATE public.%I AS t SET user_id = a.owner_user_id FROM public.accounts AS a WHERE a.id = t.account_id AND t.user_id = $1 AND t.account_id <> $2',
      v_table
    ) USING p_owner_user_id, p_account_id;
  END LOOP;

  DELETE FROM public.accounts WHERE id = p_account_id;

  RETURN v_detached;
END;
$$;

ALTER FUNCTION public.delete_account(UUID, UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.delete_account(UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_account(UUID, UUID) TO service_role;
