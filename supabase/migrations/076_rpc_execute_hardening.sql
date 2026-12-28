-- Restrict SECURITY DEFINER RPC entry points to the roles that need them.
-- Trigger functions are invoked by PostgreSQL triggers; they are not RPC APIs.
BEGIN;

REVOKE EXECUTE ON FUNCTION public.broadcast_recipient_aggregate_trigger() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.notify_conversation_assigned() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public._bcast_cols_for_status(text) FROM PUBLIC, anon, authenticated;

-- Membership is evaluated inside RLS and server RPCs for signed-in users.
REVOKE EXECUTE ON FUNCTION public.is_account_member(uuid, public.account_role_enum) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_account_member(uuid, public.account_role_enum) TO authenticated;

-- Invite previews are intentionally public: possession of the high-entropy
-- invitation token hash is required to see the limited invitation summary.
REVOKE EXECUTE ON FUNCTION public.peek_invitation(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.peek_invitation(text) TO anon, authenticated;

-- All state-changing account RPCs require an authenticated caller.
REVOKE EXECUTE ON FUNCTION public.redeem_invitation(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.redeem_invitation(text) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.set_member_role(uuid, public.account_role_enum) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_member_role(uuid, public.account_role_enum) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.touch_presence(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.touch_presence(text) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.transfer_account_ownership(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.transfer_account_ownership(uuid) TO authenticated;

-- Fix the row-policy init-plan warning: evaluate auth.uid() once per statement.
DROP POLICY IF EXISTS "Agents can create service requests" ON public.service_requests;
CREATE POLICY "Agents can create service requests"
  ON public.service_requests
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_account_member(account_id, 'agent'::public.account_role_enum)
    AND created_by_user_id = (SELECT auth.uid())
  );

-- These helper/trigger functions use only pg_catalog built-ins and NEW/OLD.
-- A fixed search_path prevents caller-controlled object shadowing.
ALTER FUNCTION public._bcast_cols_for_status(text) SET search_path = pg_catalog;
ALTER FUNCTION public.update_ai_configs_updated_at() SET search_path = pg_catalog;
ALTER FUNCTION public.update_ai_knowledge_documents_updated_at() SET search_path = pg_catalog;
ALTER FUNCTION public.update_updated_at_column() SET search_path = pg_catalog;

COMMIT;
