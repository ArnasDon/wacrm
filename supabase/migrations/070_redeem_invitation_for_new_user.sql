CREATE OR REPLACE FUNCTION public.redeem_invitation_for_new_user(
  p_token_hash TEXT,
  p_user_id UUID
) RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_inv public.account_invitations%ROWTYPE;
  v_invite_found BOOLEAN;
  v_old_account_id UUID;
BEGIN
  SELECT * INTO v_inv
  FROM public.account_invitations
  WHERE token_hash = p_token_hash
  FOR UPDATE;
  v_invite_found := FOUND;

  SELECT p.account_id
  INTO v_old_account_id
  FROM public.profiles p
  JOIN public.accounts a ON a.id = p.account_id
  WHERE p.user_id = p_user_id
    AND p.account_role = 'owner'
    AND a.owner_user_id = p_user_id
  FOR UPDATE OF p, a;

  IF v_old_account_id IS NULL
     OR NOT EXISTS (
       SELECT 1 FROM auth.users u
       WHERE u.id = p_user_id
         AND u.email_confirmed_at IS NULL
     )
     OR EXISTS (
       SELECT 1 FROM public.profiles
       WHERE account_id = v_old_account_id
         AND user_id <> p_user_id
     )
  THEN
    RETURN 'user_not_eligible';
  END IF;

  IF NOT v_invite_found
     OR v_inv.accepted_at IS NOT NULL
     OR v_inv.expires_at <= now()
  THEN
    DELETE FROM public.accounts WHERE id = v_old_account_id;
    RETURN 'invite_unavailable';
  END IF;

  UPDATE public.profiles
  SET account_id = v_inv.account_id,
      account_role = v_inv.role
  WHERE user_id = p_user_id;

  UPDATE public.account_invitations
  SET accepted_at = now(),
      accepted_by_user_id = p_user_id
  WHERE id = v_inv.id;

  DELETE FROM public.accounts WHERE id = v_old_account_id;

  RETURN 'redeemed';
END;
$$;

ALTER FUNCTION public.redeem_invitation_for_new_user(TEXT, UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.redeem_invitation_for_new_user(TEXT, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.redeem_invitation_for_new_user(TEXT, UUID) TO service_role;
