import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fakeDb, withTexts } from '@/components/contacts/testing';
import { publishPulse, type InboxPulse } from '@/lib/inbox/pulse';

const mocks = vi.hoisted(() => ({ client: null as unknown, permissions: new Set(['calls.control']), user: { id: 'ana' }, account: { id: 'acct' } }));
vi.mock('@/lib/supabase/client', () => ({ createClient: () => mocks.client }));
vi.mock('@/hooks/use-auth', () => ({
  useAuth: () => ({ user: mocks.user, account: mocks.account, workspacePermissions: mocks.permissions }),
}));
vi.mock('next/navigation', () => ({ usePathname: () => '/dashboard' }));
vi.mock('@/lib/calls/ringtone', () => ({ startRingtone: vi.fn(), stopRingtone: vi.fn(), registerAudioUnlockListener: () => () => {} }));
vi.mock('@/lib/calls/peer', () => ({ CallPeerSession: vi.fn() }));
vi.mock('@/lib/inbox/account-channel', () => ({ subscribeAccountChannel: () => () => {} }));
const { useIncomingCalls } = await import('./use-incoming-calls');

let db: ReturnType<typeof fakeDb>;
let distributed: boolean;
const pulse = (over: Partial<InboxPulse>) =>
  act(() => publishPulse('ana:acct', { calls: false, ringing: null, rows: [], ...over } as InboxPulse));
const asked = () => db.calls.filter((call) => call.table === 'call_sessions').length;
const minute = () => act(async () => void (await vi.advanceTimersByTimeAsync(60_000)));
beforeEach(() => {
  vi.useFakeTimers();
  distributed = false;
  mocks.permissions = new Set(['calls.control']);
  mocks.client = (db = fakeDb((call) => (call.table === 'call_sessions' ? { data: null } : { data: null }))).client;
  vi.stubGlobal('fetch', vi.fn(async (url: string) => url === '/api/calls/settings'
    ? Response.json({ settings: { distribution_enabled: distributed } })
    : Response.json({ id: 'call', accountId: 'acct', canAnswer: true, contactId: null, status: 'ringing', expiresAt: new Date(Date.now() + 30_000).toISOString() })));
});
afterEach(() => {
  pulse({});
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const start = async () => {
  const hook = renderHook(() => useIncomingCalls(), { wrapper: ({ children }) => withTexts(<>{children}</>) });
  await act(async () => void (await vi.advanceTimersByTimeAsync(0)));
  return hook;
};

it('whoever gets no calls does not ask for them over and over (PERF-006)', async () => {
  await start();
  const before = asked();
  await minute();
  expect(asked()).toBe(before);
});

it.each([
  ['the team hands them out', () => { distributed = true; }],
  ['this person was called lately', () => pulse({ calls: true })],
])('it asks every 5 s when %s', async (_why, given) => {
  given();
  await start();
  const before = asked();
  await minute();
  expect(asked() - before).toBe(12);
});

it('without permission to answer, the settings are not even asked for', async () => {
  mocks.permissions = new Set();
  distributed = true;
  await start();
  const before = asked();
  await minute();
  expect(asked()).toBe(before);
  expect(fetch).not.toHaveBeenCalled();
});

it('the first call ever rings too, though its event was lost', async () => {
  const { result } = await start();
  expect(result.current.incomingSession).toBeNull();
  pulse({ ringing: 'call' });
  vi.useRealTimers();
  await waitFor(() => expect(result.current.incomingSession?.id).toBe('call'));
});
