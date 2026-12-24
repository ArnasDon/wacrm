import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  listContacts: vi.fn(),
  listTags: vi.fn(),
}));

vi.mock('@/lib/auth/api-context', () => ({
  requireApiKey: async () => ({ accountId: 'acct-1' }),
}));

vi.mock('@/lib/db/repositories/contact.repo', () => ({
  listContacts: (...args: unknown[]) => mocks.listContacts(...args),
  listTags: (...args: unknown[]) => mocks.listTags(...args),
}));

import { GET } from './route';

beforeEach(() => {
  mocks.listContacts.mockReset().mockResolvedValue({ contacts: [], total: 0 });
  mocks.listTags.mockReset().mockResolvedValue([]);
});

describe('GET /api/v1/contacts', () => {
  it('rejects a non-UUID tag filter with 400 bad_request without querying', async () => {
    const res = await GET(new Request('http://test/api/v1/contacts?tag=vip'));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: { code: 'bad_request' } });
    expect(mocks.listContacts).not.toHaveBeenCalled();
  });

  it('forwards +E.164 search terms to listContacts (which also searches phoneNormalized digits)', async () => {
    const res = await GET(
      new Request('http://test/api/v1/contacts?search=%2B14155551234'),
    );
    expect(res.status).toBe(200);
    expect(mocks.listContacts).toHaveBeenCalledWith(
      'acct-1',
      expect.objectContaining({ search: '+14155551234' }),
    );
  });
});
