-- Lo que c0fbc4a pide a la base desde la sesion de cada usuario. Falla en
-- cuanto una de esas consultas deja de funcionar.
BEGIN;
SET LOCAL ROLE authenticated;
DO $$
DECLARE r text; n bigint; a uuid;
BEGIN
  FOREACH r IN ARRAY ARRAY['1','2','3'] LOOP
    PERFORM set_config('request.jwt.claim.sub', 'a0000000-0000-4000-8000-00000000000' || r, true);
    SELECT account_id INTO a FROM public.profiles WHERE user_id = auth.uid();
    SELECT count(*) INTO n FROM (SELECT * FROM public.whatsapp_config) x;  -- send-message.ts:252
    IF n <> 1 THEN RAISE EXCEPTION 'usuario %: WhatsApp no configurado', r; END IF;
    PERFORM provider, model, api_key, embeddings_api_key FROM public.ai_configs;  -- ai/config.ts:42
    IF NOT FOUND THEN RAISE EXCEPTION 'usuario %: IA sin configurar', r; END IF;
    PERFORM * FROM public.call_sessions;  -- use-incoming-calls.ts:112
    IF r <> '3' THEN
      UPDATE public.ai_configs SET updated_at = now();  -- ai/config/route.ts:275
      GET DIAGNOSTICS n = ROW_COUNT;
      IF n <> 1 THEN RAISE EXCEPTION 'usuario %: no guarda la IA', r; END IF;
    END IF;
    IF r = '1' THEN  -- ads/accounts/route.ts:138
      INSERT INTO public.ad_accounts (account_id, platform, external_id, name, access_token_encrypted)
      VALUES (a, 'meta', 'act_a', 'x', 'y')
      ON CONFLICT (account_id, platform, external_id) DO UPDATE SET access_token_encrypted = excluded.access_token_encrypted;
    END IF;
  END LOOP;
  -- contacts/page.tsx:275. Con texto transcrito ya no puede, y es a proposito.
  DELETE FROM public.contacts WHERE id = 'a1000000-0000-4000-8000-000000000008';
  IF NOT FOUND THEN RAISE EXCEPTION 'un agente no borra contactos'; END IF;
  PERFORM 1 FROM public.automations;  -- automations/page.tsx:74; escribe con service_role
  PERFORM 1 FROM public.flow_runs;    -- flows/[id]/runs/route.ts:41
  -- auto-reply.ts:79 no responde si el chat quedo pausado al cerrarlo.
  UPDATE public.conversations SET status = 'closed' WHERE id = 'a2000000-0000-4000-8000-000000000001';
  IF (SELECT ai_autoreply_disabled FROM public.conversations WHERE id = 'a2000000-0000-4000-8000-000000000001') THEN
    RAISE EXCEPTION 'cerrar un chat deja muda a la IA anterior';
  END IF;
END $$;
RESET ROLE;
-- invitations/[token]/redeem: alta nueva que acepta el enlace del owner.
INSERT INTO auth.users (id, email, email_confirmed_at) VALUES ('c0000000-0000-4000-8000-000000000001', 'nuevo@example.invalid', now());
SELECT set_config('request.jwt.claim.sub', 'c0000000-0000-4000-8000-000000000001', true);
SET LOCAL ROLE authenticated;
SELECT public.redeem_invitation('hash-a');
RESET ROLE;
DO $$ BEGIN
  IF (SELECT account_role FROM public.profiles WHERE user_id = 'c0000000-0000-4000-8000-000000000001') <> 'agent'
  THEN RAISE EXCEPTION 'el enlace de invitacion no une al equipo'; END IF;
END $$;
ROLLBACK;
