import { beforeEach, describe, expect, it, vi } from 'vitest';

// ---- state the mocks read -------------------------------------------------
let signedIn = true;
let isPlatformAdmin = true;
let ownAccountId = 'aaaaaaaa-0000-0000-0000-000000000001';
let rpcResult: { data: unknown; error: unknown } = { data: [], error: null };
let updateResult: { data: unknown; error: unknown } = { data: null, error: null };
const rpcCalls: { fn: string; args: Record<string, unknown> }[] = [];
const accountUpdates: Record<string, unknown>[] = [];

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({
    auth: {
      getUser: vi.fn(async () => ({ data: { user: signedIn ? { id: 'user-1' } : null } })),
    },
  })),
}));

vi.mock('@supabase/supabase-js', () => ({
  createClient: vi.fn(() => ({
    rpc: vi.fn(async (fn: string, args: Record<string, unknown>) => {
      rpcCalls.push({ fn, args });
      return rpcResult;
    }),
    from: vi.fn((table: string) => {
      const b: Record<string, unknown> = {};
      b.select = vi.fn(() => b);
      b.eq = vi.fn(() => b);
      b.update = vi.fn((patch: Record<string, unknown>) => {
        accountUpdates.push(patch);
        return b;
      });
      b.maybeSingle = vi.fn(async () => {
        if (table === 'platform_admins') {
          return { data: isPlatformAdmin ? { user_id: 'user-1' } : null, error: null };
        }
        if (table === 'profiles') return { data: { account_id: ownAccountId }, error: null };
        if (table === 'accounts') return updateResult;
        return { data: null, error: null };
      });
      return b;
    }),
  })),
}));

import { GET } from './route';
import { PATCH } from './[id]/route';

const OTHER = 'bbbbbbbb-0000-0000-0000-000000000002';

function patch(id: string, body: unknown) {
  return PATCH(
    new Request(`http://x/api/platform/accounts/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) },
  );
}

beforeEach(() => {
  signedIn = true;
  isPlatformAdmin = true;
  ownAccountId = 'aaaaaaaa-0000-0000-0000-000000000001';
  rpcResult = { data: [], error: null };
  updateResult = { data: { id: OTHER, suspended_at: 'now', suspended_reason: null }, error: null };
  rpcCalls.length = 0;
  accountUpdates.length = 0;
  vi.spyOn(console, 'info').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('GET /api/platform/accounts', () => {
  it('401s without a session', async () => {
    signedIn = false;
    const res = await GET(new Request('http://x/api/platform/accounts'));
    expect(res.status).toBe(401);
    expect(rpcCalls).toHaveLength(0);
  });

  it('403s for a user who is not a platform admin', async () => {
    isPlatformAdmin = false;
    const res = await GET(new Request('http://x/api/platform/accounts'));
    expect(res.status).toBe(403);
    expect(rpcCalls).toHaveLength(0);
  });

  it('passes search and paging to the RPC and normalises counts', async () => {
    rpcResult = {
      data: [
        {
          account_id: OTHER,
          name: 'Acme',
          member_count: '3',
          contact_count: '120',
          conversation_count: '40',
          total_count: '51',
        },
      ],
      error: null,
    };
    const res = await GET(new Request('http://x/api/platform/accounts?search=acme&page=3'));
    expect(res.status).toBe(200);
    expect(rpcCalls[0]).toEqual({
      fn: 'platform_list_accounts',
      args: { p_search: 'acme', p_limit: 25, p_offset: 50 },
    });
    const body = await res.json();
    expect(body.total).toBe(51);
    expect(body.page).toBe(3);
    expect(body.accounts[0]).toMatchObject({ member_count: 3, contact_count: 120, conversation_count: 40 });
    expect(body.accounts[0]).not.toHaveProperty('total_count');
  });

  it('500s when the RPC fails', async () => {
    rpcResult = { data: null, error: { message: 'boom' } };
    const res = await GET(new Request('http://x/api/platform/accounts'));
    expect(res.status).toBe(500);
  });
});

describe('PATCH /api/platform/accounts/[id]', () => {
  it('403s for a non platform admin', async () => {
    isPlatformAdmin = false;
    const res = await patch(OTHER, { suspended: true });
    expect(res.status).toBe(403);
    expect(accountUpdates).toHaveLength(0);
  });

  it('404s on a malformed id and 400s on a bad body', async () => {
    expect((await patch('not-a-uuid', { suspended: true })).status).toBe(404);
    expect((await patch(OTHER, { suspended: 'yes' })).status).toBe(400);
    expect(accountUpdates).toHaveLength(0);
  });

  it('refuses to suspend the admin’s own account', async () => {
    ownAccountId = OTHER;
    const res = await patch(OTHER, { suspended: true, reason: 'x' });
    expect(res.status).toBe(400);
    expect(accountUpdates).toHaveLength(0);
  });

  it('suspends with a reason and who did it', async () => {
    const res = await patch(OTHER, { suspended: true, reason: ' overdue ' });
    expect(res.status).toBe(200);
    expect(accountUpdates[0]).toMatchObject({ suspended_reason: 'overdue', suspended_by: 'user-1' });
    expect(typeof accountUpdates[0].suspended_at).toBe('string');
  });

  it('reinstates by clearing every suspension field', async () => {
    const res = await patch(OTHER, { suspended: false });
    expect(res.status).toBe(200);
    expect(accountUpdates[0]).toEqual({
      suspended_at: null,
      suspended_reason: null,
      suspended_by: null,
      suspended_for_billing: false,
    });
  });

  it('404s when the account does not exist', async () => {
    updateResult = { data: null, error: null };
    const res = await patch(OTHER, { suspended: false });
    expect(res.status).toBe(404);
  });
});
