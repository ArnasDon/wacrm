-- Evaluate auth.uid() as an init-plan value instead of once per row.
-- This preserves the existing access predicates while improving RLS query plans.
BEGIN;

DROP POLICY IF EXISTS messages_insert_own_agent ON public.messages;
CREATE POLICY messages_insert_own_agent
  ON public.messages
  FOR INSERT
  TO authenticated
  WITH CHECK (
    sender_type = 'agent'
    AND sender_id = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1
      FROM public.conversations c
      WHERE c.id = messages.conversation_id
        AND public.is_account_member(c.account_id, 'agent'::public.account_role_enum)
    )
  );

DROP POLICY IF EXISTS notifications_select ON public.notifications;
CREATE POLICY notifications_select
  ON public.notifications
  FOR SELECT
  TO public
  USING ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS notifications_update ON public.notifications;
CREATE POLICY notifications_update
  ON public.notifications
  FOR UPDATE
  TO public
  USING ((SELECT auth.uid()) = user_id)
  WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS profiles_select ON public.profiles;
CREATE POLICY profiles_select
  ON public.profiles
  FOR SELECT
  TO public
  USING (
    (SELECT auth.uid()) = user_id
    OR public.is_account_member(account_id)
  );

DROP POLICY IF EXISTS profiles_update ON public.profiles;
CREATE POLICY profiles_update
  ON public.profiles
  FOR UPDATE
  TO public
  USING ((SELECT auth.uid()) = user_id)
  WITH CHECK ((SELECT auth.uid()) = user_id);

COMMIT;
