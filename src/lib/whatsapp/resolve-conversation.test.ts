import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getWhatsappConfig: vi.fn(),
  resolveAccountAuditUserId: vi.fn(),
  findContactByPhone: vi.fn(),
  createContact: vi.fn(),
  findOrCreateConversation: vi.fn(),
}));

vi.mock('@/lib/db/repositories/whatsapp.repo', () => ({
  getWhatsappConfig: mocks.getWhatsappConfig,
}));
vi.mock('@/lib/db/repositories/platform.repo', () => ({
  resolveAccountAuditUserId: mocks.resolveAccountAuditUserId,
}));
vi.mock('@/lib/db/repositories/contact.repo', () => ({
  findContactByPhone: mocks.findContactByPhone,
  createContact: mocks.createContact,
}));
vi.mock('@/lib/db/repositories/inbox.repo', () => ({
  findOrCreateConversation: mocks.findOrCreateConversation,
}));

import { AccountConflictError } from '@/lib/db/repositories/account-errors';
import { resolveConversationByPhone } from './resolve-conversation';
import { SendMessageError } from './send-message';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getWhatsappConfig.mockResolvedValue({ user_id: 'owner-1' });
  mocks.resolveAccountAuditUserId.mockResolvedValue('owner-1');
  mocks.findContactByPhone.mockResolvedValue(null);
  mocks.createContact.mockResolvedValue({ id: 'c2' });
  mocks.findOrCreateConversation.mockResolvedValue({
    conversation: { id: 'cv2' },
    created: true,
  });
});

describe('resolveConversationByPhone', () => {
  it('rejects an invalid phone before any DB call', async () => {
    await expect(
      resolveConversationByPhone('acct', 'not-a-phone'),
    ).rejects.toBeInstanceOf(SendMessageError);
    expect(mocks.getWhatsappConfig).not.toHaveBeenCalled();
  });

  it('rejects a national-format number (no leading +) before any DB call (#586)', async () => {
    await expect(
      resolveConversationByPhone('acct', '4155551212'),
    ).rejects.toMatchObject({ code: 'bad_request', status: 400 });
    await expect(
      resolveConversationByPhone('acct', '14155550123'),
    ).rejects.toMatchObject({ code: 'bad_request', status: 400 });
    expect(mocks.getWhatsappConfig).not.toHaveBeenCalled();
  });

  it('fails with whatsapp_not_configured when no config owner exists', async () => {
    mocks.getWhatsappConfig.mockResolvedValue(null);
    await resolveConversationByPhone('acct', '+14155550123').catch(
      (e: SendMessageError) => {
        expect(e.code).toBe('whatsapp_not_configured');
        expect(e.status).toBe(400);
      },
    );
    await expect(
      resolveConversationByPhone('acct', '+14155550123'),
    ).rejects.toBeInstanceOf(SendMessageError);
  });

  it('returns the existing contact + conversation without creating', async () => {
    mocks.findContactByPhone.mockResolvedValue({ id: 'c1', phone: '14155550123' });
    mocks.findOrCreateConversation.mockResolvedValue({
      conversation: { id: 'cv1' },
      created: false,
    });
    const res = await resolveConversationByPhone('acct', '+1 (415) 555-0123');
    expect(res).toEqual({
      conversationId: 'cv1',
      contactId: 'c1',
      contactCreated: false,
      conversationCreated: false,
    });
    expect(mocks.createContact).not.toHaveBeenCalled();
  });

  it('creates contact + conversation when none exist', async () => {
    const res = await resolveConversationByPhone('acct', '+14155550199', 'Jane');
    expect(res).toEqual({
      conversationId: 'cv2',
      contactId: 'c2',
      contactCreated: true,
      conversationCreated: true,
    });
  });

  it('never renames an existing contact when a name is passed', async () => {
    mocks.findContactByPhone.mockResolvedValue({
      id: 'c1',
      phone: '14155550123',
      name: 'Jane Doe',
    });
    mocks.findOrCreateConversation.mockResolvedValue({
      conversation: { id: 'cv1' },
      created: false,
    });
    const res = await resolveConversationByPhone(
      'acct',
      '+14155550123',
      'Somebody Else',
    );
    expect(res.contactId).toBe('c1');
    expect(mocks.createContact).not.toHaveBeenCalled();
  });

  it('reports a newly created conversation for an existing contact', async () => {
    mocks.findContactByPhone.mockResolvedValue({ id: 'c1', phone: '14155550123' });
    mocks.findOrCreateConversation.mockResolvedValue({
      conversation: { id: 'cv-new' },
      created: true,
    });
    const res = await resolveConversationByPhone('acct', '+14155550123');
    expect(res).toEqual({
      conversationId: 'cv-new',
      contactId: 'c1',
      contactCreated: false,
      conversationCreated: true,
    });
  });

  it('re-resolves an existing contact when the insert loses a unique race', async () => {
    mocks.findContactByPhone
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 'c-raced', phone: '14155550123' });
    mocks.createContact.mockRejectedValue(new AccountConflictError('dup'));
    mocks.findOrCreateConversation.mockResolvedValue({
      conversation: { id: 'cv-raced' },
      created: false,
    });
    const res = await resolveConversationByPhone('acct', '+14155550123');
    expect(res.contactId).toBe('c-raced');
    expect(res.contactCreated).toBe(false);
    expect(res.conversationId).toBe('cv-raced');
    expect(res.conversationCreated).toBe(false);
  });

  it('re-resolves the conversation when the insert loses a unique race', async () => {
    mocks.findContactByPhone.mockResolvedValue({ id: 'c1', phone: '14155550123' });
    mocks.findOrCreateConversation.mockResolvedValue({
      conversation: { id: 'cv-raced' },
      created: false,
    });
    const res = await resolveConversationByPhone('acct', '+14155550123');
    expect(res).toEqual({
      conversationId: 'cv-raced',
      contactId: 'c1',
      contactCreated: false,
      conversationCreated: false,
    });
  });
});
