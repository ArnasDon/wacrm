import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  listConversations: vi.fn(),
}));

vi.mock('@/lib/auth/api-context', () => ({
  requireApiKey: async () => ({ accountId: 'acct-1' }),
}));

vi.mock('@/lib/db/repositories/inbox.repo', () => ({
  listConversations: (...args: unknown[]) => mocks.listConversations(...args),
}));

vi.mock('@/lib/db/repositories/contact.repo', () => ({
  getContactById: vi.fn(async () => null),
}));

import { GET } from './route';

beforeEach(() => {
  mocks.listConversations.mockReset().mockResolvedValue([]);
});

describe('GET /api/v1/conversations', () => {
  it('rejects a non-UUID contact_id with 400 bad_request', async () => {
    const res = await GET(
      new Request('http://test/api/v1/conversations?contact_id=not-a-uuid'),
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: { code: 'bad_request' } });
    expect(mocks.listConversations).not.toHaveBeenCalled();
  });

  it('filters by a valid contact_id', async () => {
    const contactId = '11111111-1111-4111-8111-111111111111';
    const res = await GET(
      new Request(`http://test/api/v1/conversations?contact_id=${contactId}`),
    );
    expect(res.status).toBe(200);
    expect(mocks.listConversations).toHaveBeenCalledWith(
      'acct-1',
      expect.objectContaining({ contactId }),
    );
  });
});
