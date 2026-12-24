import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireRole: vi.fn(),
  addContactTagAtomic: vi.fn(),
  removeContactTagAtomic: vi.fn(),
  runAutomationsForTrigger: vi.fn(),
}));

vi.mock('@/lib/auth/account', () => ({
  requireRole: mocks.requireRole,
  toErrorResponse: vi.fn(() =>
    Response.json({ error: 'auth failed' }, { status: 403 }),
  ),
}));

vi.mock('@/lib/db/repositories/contact.repo', () => ({
  addContactTagAtomic: mocks.addContactTagAtomic,
  removeContactTagAtomic: mocks.removeContactTagAtomic,
}));

vi.mock('@/lib/automations/engine', () => ({
  runAutomationsForTrigger: mocks.runAutomationsForTrigger,
}));

import { DELETE, POST } from './route';

const context = {
  accountId: 'account-1',
  userId: 'user-1',
  role: 'agent',
  account: { id: 'account-1', name: 'Acme' },
};

function request(method: 'POST' | 'DELETE', body: unknown) {
  return new Request('http://localhost/api/contacts/contact-1/tags', {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

const params = { params: Promise.resolve({ id: 'contact-1' }) };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireRole.mockResolvedValue(context);
});

describe('/api/contacts/[id]/tags', () => {
  it('requires an agent and dispatches a newly-added tag', async () => {
    mocks.addContactTagAtomic.mockResolvedValue({ added: true });
    mocks.runAutomationsForTrigger.mockResolvedValue(undefined);

    const response = await POST(request('POST', { tag_id: 'tag-1' }), params);

    expect(response.status).toBe(200);
    expect(mocks.requireRole).toHaveBeenCalledWith('agent');
    expect(mocks.addContactTagAtomic).toHaveBeenCalledWith(
      'account-1',
      'contact-1',
      'tag-1',
    );
    expect(mocks.runAutomationsForTrigger).toHaveBeenCalledWith({
      accountId: 'account-1',
      triggerType: 'tag_added',
      contactId: 'contact-1',
      context: { tag_id: 'tag-1', vars: { _tag_chain_depth: 1 } },
    });
  });

  it('rejects a missing tag id before writing', async () => {
    const response = await POST(request('POST', {}), params);
    expect(response.status).toBe(400);
    expect(mocks.addContactTagAtomic).not.toHaveBeenCalled();
  });

  it('removes a tag through the same account-scoped route', async () => {
    mocks.removeContactTagAtomic.mockResolvedValue(undefined);

    const response = await DELETE(
      request('DELETE', { tag_id: 'tag-1' }),
      params,
    );

    expect(response.status).toBe(200);
    expect(mocks.removeContactTagAtomic).toHaveBeenCalledWith(
      'account-1',
      'contact-1',
      'tag-1',
    );
  });
});
