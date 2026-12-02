-- AG LABS: a refresh must write only if the credential it used is still
-- stored. The encrypted values travel in the RPC body, not in the URL.
CREATE OR REPLACE FUNCTION public.aglabs_save_chatgpt_refresh(
  p_account_id uuid,
  p_previous text,
  p_replacement text
) RETURNS boolean
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
AS $$
  WITH saved AS (
    UPDATE public.ai_configs
    SET api_key = p_replacement
    WHERE account_id = p_account_id AND provider = 'chatgpt' AND api_key = p_previous
    RETURNING id
  )
  SELECT EXISTS (SELECT 1 FROM saved);
$$;

REVOKE ALL ON FUNCTION public.aglabs_save_chatgpt_refresh(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.aglabs_save_chatgpt_refresh(uuid, text, text) TO service_role;
