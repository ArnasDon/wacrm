-- 072_broadcast_flow_roles
--
-- La base pide el mismo rol que la API y la interfaz:
--   campañas  admin o propietario.
--   flujos    admin o propietario, y solo a través de la API, que valida el
--             flujo antes de activarlo y escribe con service_role.
-- Leer no cambia: cualquier miembro sigue viendo campañas y flujos.
--
-- Se aplica DESPUÉS de desplegar la interfaz que oculta estas acciones a los
-- demás roles. Se puede ejecutar más de una vez.

SET LOCAL lock_timeout = '3s';

ALTER POLICY broadcasts_insert ON public.broadcasts
  WITH CHECK (public.is_account_member(account_id, 'admin'));
ALTER POLICY broadcasts_update ON public.broadcasts
  USING (public.is_account_member(account_id, 'admin'));
ALTER POLICY broadcasts_delete ON public.broadcasts
  USING (public.is_account_member(account_id, 'admin'));
ALTER POLICY broadcast_recipients_modify ON public.broadcast_recipients
  USING (EXISTS (
    SELECT 1 FROM public.broadcasts b
    WHERE b.id = broadcast_recipients.broadcast_id AND public.is_account_member(b.account_id, 'admin')
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.broadcasts b
    WHERE b.id = broadcast_recipients.broadcast_id AND public.is_account_member(b.account_id, 'admin')
  ));

ALTER POLICY flows_insert ON public.flows
  WITH CHECK (public.is_account_member(account_id, 'admin'));
ALTER POLICY flows_update ON public.flows
  USING (public.is_account_member(account_id, 'admin'));
ALTER POLICY flows_delete ON public.flows
  USING (public.is_account_member(account_id, 'admin'));
ALTER POLICY flow_nodes_modify ON public.flow_nodes
  USING (EXISTS (
    SELECT 1 FROM public.flows f
    WHERE f.id = flow_nodes.flow_id AND public.is_account_member(f.account_id, 'admin')
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.flows f
    WHERE f.id = flow_nodes.flow_id AND public.is_account_member(f.account_id, 'admin')
  ));

-- Igual que las automatizaciones desde la 061.
REVOKE INSERT, UPDATE, DELETE ON public.flows, public.flow_nodes FROM anon, authenticated;

INSERT INTO public.schema_release (version, bundle)
VALUES ('072', 'supabase/migrations/072_broadcast_flow_roles.sql')
ON CONFLICT (version) DO NOTHING;
