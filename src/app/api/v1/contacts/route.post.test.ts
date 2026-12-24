import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  findContactByPhone: vi.fn(),
  createContact: vi.fn(),
  getContactById: vi.fn(),
  listTags: vi.fn(),
  createTag: vi.fn(),
  addContactTagAtomic: vi.fn(),
}));

vi.mock('@/lib/auth/api-context', () => ({
  requireApiKey: async () => ({ accountId: 'acct-1', keyId: 'key-1', createdBy: 'user-1' }),
}));

vi.mock('@/lib/db/repositories/contact.repo', () => ({
  findContactByPhone: (...args: unknown[]) => mocks.findContactByPhone(...args),
  createContact: (...args: unknown[]) => mocks.createContact(...args),
  getContactById: (...args: unknown[]) => mocks.getContactById(...args),
  listTags: (...args: unknown[]) => mocks.listTags(...args),
  createTag: (...args: unknown[]) => mocks.createTag(...args),
  addContactTagAtomic: (...args: unknown[]) => mocks.addContactTagAtomic(...args),
}));

import { POST } from './route';

function createRequest(body: Record<string, unknown>) {
  return new Request('http://test/api/v1/contacts', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function makeContact(tagIds: string[] = []) {
  return {
    id: 'contact-1',
    phone: '+14155550123',
    name: 'Alice',
    email: null,
    company: null,
    avatar_url: null,
    tag_ids: tagIds,
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
  };
}

beforeEach(() => {
  mocks.findContactByPhone.mockReset();
  mocks.createContact.mockReset();
  mocks.getContactById.mockReset();
  mocks.listTags.mockReset().mockResolvedValue([
    { id: 'tag-existing', name: 'vip', color: '#000' },
    { id: 'tag-new', name: 'promo', color: '#111' },
  ]);
  mocks.createTag.mockReset();
  mocks.addContactTagAtomic.mockReset().mockResolvedValue(true);
});

describe('POST /api/v1/contacts tags', () => {
  it('adds the requested tags to an existing contact without removing others', async () => {
    mocks.findContactByPhone.mockResolvedValue(makeContact(['tag-existing']));
    mocks.getContactById.mockResolvedValue(makeContact(['tag-existing', 'tag-new']));

    const res = await POST(createRequest({ phone: '+14155550123', tags: ['promo'] }));

    expect(res.status).toBe(200);
    expect(mocks.addContactTagAtomic).toHaveBeenCalledWith('acct-1', 'contact-1', 'tag-new');
    const json = await res.json();
    expect(json.data.tags.map((t: { id: string }) => t.id)).toEqual([
      'tag-existing',
      'tag-new',
    ]);
  });

  it('sets the tags of a newly created contact', async () => {
    mocks.findContactByPhone.mockResolvedValue(null);
    mocks.createContact.mockResolvedValue(makeContact([]));
    mocks.getContactById.mockResolvedValue(makeContact(['tag-existing']));

    const res = await POST(createRequest({ phone: '+14155550123', tags: ['vip'] }));

    expect(res.status).toBe(201);
    expect(mocks.addContactTagAtomic).toHaveBeenCalledWith('acct-1', 'contact-1', 'tag-existing');
  });

  it('leaves tags alone when none are passed', async () => {
    mocks.findContactByPhone.mockResolvedValue(makeContact(['tag-existing']));
    const res = await POST(createRequest({ phone: '+14155550123' }));
    expect(res.status).toBe(200);
    expect(mocks.addContactTagAtomic).not.toHaveBeenCalled();
  });
});
