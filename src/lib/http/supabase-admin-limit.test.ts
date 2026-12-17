import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { supabaseAdmin } from '@/lib/supabase/admin';

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://db.test');
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'synthetic');
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it('ends a database request that gets no answer, without repeating it (API-006)', async () => {
  const silent = vi.fn(
    (_url: unknown, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal!.reason));
      }),
  );
  vi.stubGlobal('fetch', silent);

  let error: { message: string } | null | undefined;
  void supabaseAdmin()
    .from('contacts')
    .select('id')
    .then((result) => (error = result.error));
  await vi.advanceTimersByTimeAsync(60_000);

  expect(error?.message).toMatch(/30 seconds/);
  expect(silent).toHaveBeenCalledOnce();
});
