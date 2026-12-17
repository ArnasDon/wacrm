-- ============================================================
-- 071_member_offboarding
--
-- Dar de baja a un miembro revoca las claves API que creó en la empresa y
-- deja sin asignar sus conversaciones. El resto de la función es el de la
-- 061: devuelve lo mismo y con los mismos códigos de error, así que sirve a
-- la aplicación desplegada antes y después de esta entrega. Idempotente.
--
-- No toca bajas anteriores: revisar las claves de quien ya salió es una
-- decisión de cada empresa.
-- ============================================================

CREATE OR REPLACE FUNCTION public.remove_account_member(
  p_user_id UUID
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_account_id UUID;
  v_target_account_id UUID;
  v_target_role account_role_enum;
  v_target_name TEXT;
  v_target_email TEXT;
  v_new_account_id UUID;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT account_id
  INTO v_caller_account_id
  FROM profiles
  WHERE user_id = auth.uid();

  IF v_caller_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no account' USING ERRCODE = '42501';
  END IF;

  IF NOT public.has_account_permission(v_caller_account_id, 'members.manage') THEN
    RAISE EXCEPTION 'Member management is disabled for this role' USING ERRCODE = '42501';
  END IF;

  IF p_user_id = auth.uid() THEN
    RAISE EXCEPTION 'Cannot remove yourself; transfer ownership or leave the account instead'
      USING ERRCODE = '22023';
  END IF;

  SELECT account_id, account_role, full_name, email
  INTO v_target_account_id, v_target_role, v_target_name, v_target_email
  FROM profiles
  WHERE user_id = p_user_id FOR UPDATE;

  IF v_target_account_id IS NULL THEN
    RAISE EXCEPTION 'Target user not found' USING ERRCODE = '22023';
  END IF;

  IF v_target_account_id <> v_caller_account_id THEN
    RAISE EXCEPTION 'Target user is not a member of your account'
      USING ERRCODE = '42501';
  END IF;

  IF NOT public.can_manage_account_role(v_caller_account_id, v_target_role) THEN
    RAISE EXCEPTION 'Target role is outside your authority' USING ERRCODE = '42501';
  END IF;

  INSERT INTO accounts (name, owner_user_id)
  VALUES (
    COALESCE(NULLIF(v_target_name, ''), v_target_email, 'My account'),
    p_user_id
  )
  RETURNING id INTO v_new_account_id;

  UPDATE profiles
  SET account_id = v_new_account_id,
      account_role = 'owner'
  WHERE user_id = p_user_id;

  -- Lo que actuaba en nombre de esa persona deja de hacerlo. La clave no se
  -- borra: conserva el registro de quién la creó y cuándo dejó de valer.
  UPDATE api_keys
  SET revoked_at = NOW()
  WHERE account_id = v_caller_account_id
    AND created_by = p_user_id
    AND revoked_at IS NULL;

  -- Sus chats vuelven a la cola sin asignar.
  UPDATE conversations
  SET assigned_agent_id = NULL
  WHERE account_id = v_caller_account_id
    AND assigned_agent_id = p_user_id;

  RETURN v_new_account_id;
END;
$$;

REVOKE ALL ON FUNCTION public.remove_account_member(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.remove_account_member(UUID) TO authenticated;

INSERT INTO public.schema_release (version, bundle)
VALUES ('071', 'supabase/migrations/071_member_offboarding.sql')
ON CONFLICT (version) DO NOTHING;
