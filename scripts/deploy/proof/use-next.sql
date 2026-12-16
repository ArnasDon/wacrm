-- Estado que solo existe con la entrega nueva en uso.
UPDATE public.profiles SET account_role = 'supervisor' WHERE user_id = 'a0000000-0000-4000-8000-000000000005';
INSERT INTO public.account_invitations (account_id, token_hash, role, expires_at)
SELECT account_id, 'sup', 'supervisor', now() + interval '1 day' FROM public.profiles WHERE user_id = 'a0000000-0000-4000-8000-000000000001';
UPDATE public.conversations SET status = 'pending', snoozed_until = now() + interval '3 days' WHERE id = 'a2000000-0000-4000-8000-000000000008';
UPDATE public.conversations SET status = 'closed' WHERE id = 'b2000000-0000-4000-8000-000000000001';
UPDATE public.conversations SET ai_autoreply_disabled = true, ai_pause_reason = 'medical' WHERE id = 'b2000000-0000-4000-8000-000000000006';
INSERT INTO public.ai_contact_memory (account_id, contact_id, kind, value, source, expires_at)
SELECT account_id, id, 'product', 'x', 'manual', now() + interval '9 days' FROM public.contacts WHERE id = 'a1000000-0000-4000-8000-000000000001';
