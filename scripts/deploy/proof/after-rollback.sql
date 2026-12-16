DO $$ BEGIN
  IF (SELECT account_role FROM public.profiles WHERE user_id = 'a0000000-0000-4000-8000-000000000005') <> 'agent'
     OR EXISTS (SELECT 1 FROM public.account_invitations WHERE role = 'supervisor')
  THEN RAISE EXCEPTION 'Queda un supervisor'; END IF;
  IF EXISTS (SELECT 1 FROM public.conversations WHERE snoozed_until IS NOT NULL)
     OR (SELECT status FROM public.conversations WHERE id = 'a2000000-0000-4000-8000-000000000008') <> 'open'
  THEN RAISE EXCEPTION 'Queda un chat pospuesto'; END IF;
  IF (SELECT ai_autoreply_disabled FROM public.conversations WHERE id = 'b2000000-0000-4000-8000-000000000001')
     OR NOT (SELECT ai_autoreply_disabled FROM public.conversations WHERE id = 'b2000000-0000-4000-8000-000000000006')
     OR (SELECT count(*) FROM public.conversations WHERE ai_pause_reason = 'legacy') <> 8
  THEN RAISE EXCEPTION 'Pausas mal tratadas'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.ai_contact_memory WHERE value = 'x') THEN RAISE EXCEPTION 'Memoria perdida'; END IF;
END $$;
