BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = public, extensions;
SELECT plan(21);

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('99000000-0000-4000-8000-000000000001', 'agenda-a@example.invalid', '{}'),
  ('99000000-0000-4000-8000-000000000002', 'agenda-b@example.invalid', '{}');
SELECT set_config('test.agenda_a', account_id::text, true) FROM public.profiles
 WHERE user_id = '99000000-0000-4000-8000-000000000001';
SELECT set_config('test.agenda_b', account_id::text, true) FROM public.profiles
 WHERE user_id = '99000000-0000-4000-8000-000000000002';
INSERT INTO public.aglabs_agenda_professionals (account_id, id, display_name, active) VALUES
  (current_setting('test.agenda_a')::uuid, '99100000-0000-4000-8000-000000000001', 'Demo 1', true),
  (current_setting('test.agenda_a')::uuid, '99100000-0000-4000-8000-000000000002', 'Demo 2', true),
  (current_setting('test.agenda_b')::uuid, '99100000-0000-4000-8000-000000000001', 'Demo 3', true),
  (current_setting('test.agenda_b')::uuid, '99100000-0000-4000-8000-000000000003', 'Demo 4', false);

CREATE FUNCTION pg_temp.reserve(tenant text, professional int, req int, s time, e time)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER AS $$
  SELECT public.aglabs_agenda_reserve_internal(
    current_setting('test.agenda_' || tenant)::uuid,
    ('99100000-0000-4000-8000-' || lpad(professional::text, 12, '0'))::uuid,
    ('99200000-0000-4000-8000-' || lpad(req::text, 12, '0'))::uuid,
    (date '2030-01-01' + s) AT TIME ZONE 'UTC', (date '2030-01-01' + e) AT TIME ZONE 'UTC'
  );
$$;

SELECT ok((SELECT bool_and(relrowsecurity) FROM pg_class
 WHERE oid IN ('public.aglabs_agenda_professionals'::regclass, 'public.aglabs_agenda_reservations'::regclass)), 'RLS on both agenda tables');

SET LOCAL ROLE anon;
SELECT throws_ok('SELECT * FROM public.aglabs_agenda_reservations', '42501', NULL, 'anon cannot read');
SELECT throws_ok($$SELECT pg_temp.reserve('a', 1, 1, '09:00', '09:30')$$,
 '42501', NULL, 'anon cannot execute the reserve RPC');
RESET ROLE;

SET LOCAL ROLE authenticated;
SET LOCAL "request.jwt.claim.sub" TO '99000000-0000-4000-8000-000000000001';
SELECT throws_ok('SELECT * FROM public.aglabs_agenda_professionals', '42501', NULL, 'session cannot read resources directly');
SELECT throws_ok('SELECT * FROM public.aglabs_agenda_reservations', '42501', NULL, 'session cannot read reservations directly');
SELECT throws_ok($$SELECT pg_temp.reserve('a', 1, 1, '09:00', '09:30')$$,
 '42501', NULL, 'session cannot call internal RPC even for its own tenant');
RESET ROLE;

SET LOCAL ROLE service_role;
SELECT is(pg_temp.reserve('a', 1, 1, '09:00', '09:30')->>'status', 'reserved', 'server can reserve');
SELECT is(pg_temp.reserve('a', 1, 1, '09:00', '09:30')->>'id',
 (SELECT id::text FROM public.aglabs_agenda_reservations WHERE account_id = current_setting('test.agenda_a')::uuid),
 'replay returns same ID');
SELECT is(pg_temp.reserve('a', 1, 1, '09:00', '09:25')->>'status', 'request_mismatch', 'edited interval rejected');
SELECT is(pg_temp.reserve('a', 2, 1, '09:00', '09:30')->>'status', 'request_mismatch', 'edited professional rejected');
SELECT is(pg_temp.reserve('a', 1, 2, '09:15', '09:45')->>'status', 'slot_unavailable', 'partial overlap rejected');
SELECT is(pg_temp.reserve('a', 1, 3, '09:30', '10:00')->>'status', 'reserved', 'adjacent slots permitted');
SELECT is(pg_temp.reserve('a', 2, 4, '09:15', '09:45')->>'status', 'reserved', 'other professional has independent availability');
SELECT is(pg_temp.reserve('b', 1, 1, '09:00', '09:30')->>'status', 'reserved', 'same resource and request ID are scoped per company');
SELECT is(pg_temp.reserve('b', 2, 7, '09:00', '09:30')->>'status', 'professional_unavailable', 'foreign resource is not found');
SELECT is(pg_temp.reserve('b', 3, 8, '09:00', '09:30')->>'status', 'professional_unavailable', 'inactive resource cannot take bookings');
SELECT is(pg_temp.reserve('a', 1, 9, '09:00', '09:00')->>'status', 'invalid_interval_or_identity', 'zero-length booking rejected');
SELECT throws_ok($$INSERT INTO public.aglabs_agenda_reservations(account_id, professional_id, request_id, starts_at, ends_at)
 VALUES (current_setting('test.agenda_b')::uuid, '99100000-0000-4000-8000-000000000002',
 '99200000-0000-4000-8000-000000000010', '2030-01-01 09:00Z', '2030-01-01 09:30Z')$$,
 '23503', NULL, 'FK rejects cross-tenant resource');
SELECT throws_ok($$INSERT INTO public.aglabs_agenda_reservations(account_id, professional_id, request_id, starts_at, ends_at)
 VALUES (current_setting('test.agenda_a')::uuid, '99100000-0000-4000-8000-000000000001',
 '99200000-0000-4000-8000-000000000011', '2030-01-01 09:00Z', '2030-01-01 09:30Z')$$,
 '23P01', NULL, 'constraint blocks overlap even without RPC');
RESET ROLE;

UPDATE public.aglabs_agenda_reservations SET cancelled_at = now()
 WHERE account_id = current_setting('test.agenda_a')::uuid AND request_id = '99200000-0000-4000-8000-000000000001';
SET LOCAL ROLE service_role;
SELECT is(pg_temp.reserve('a', 1, 1, '09:00', '09:30')->>'status', 'cancelled', 'replay cannot resurrect cancellation');
SELECT is(pg_temp.reserve('a', 1, 12, '09:00', '09:30')->>'status', 'reserved', 'cancellation releases the slot for a new ID');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
