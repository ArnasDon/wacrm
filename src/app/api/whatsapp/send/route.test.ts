import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getContactById: vi.fn(),
  getConversationById: vi.fn(),
  findOrCreateConversation: vi.fn(),
  createOutboundMessage: vi.fn(),
  replayPendingStatusesForWamid: vi.fn(),
  getMessageById: vi.fn(),
  getWhatsappConfig: vi.fn(),
  upsertWhatsappConfig: vi.fn(),
  listMessageTemplatesByName: vi.fn(),
  pauseActiveFlowRunsForContact: vi.fn(),
  sendTemplateMessage: vi.fn(async () => ({ messageId: 'wamid-1' })),
}));

let callerRole: string = 'admin';

const CONTACT = {
  id: 'contact-1',
  account_id: 'acct-1',
  phone: '+15551234567',
};

vi.mock('next/headers', () => ({
  headers: vi.fn(async () => new Headers()),
  cookies: vi.fn(async () => ({
    getAll: () => [],
    set: vi.fn(),
  })),
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({})),
}));

vi.mock('@/lib/auth/auth', () => ({
  getSessionFromHeaders: vi.fn(async () => ({
    user: { id: 'user-1', email: 'a@test.com', name: 'User', emailVerified: true },
    sessionId: 's-1',
  })),
}));

vi.mock('@/lib/db/repositories/account.repo', () => ({
  getAccountContextByUserId: vi.fn(async () => ({
    userId: 'user-1',
    accountId: 'acct-1',
    role: callerRole,
    account: { id: 'acct-1', name: 'Acme' },
  })),
  ensurePersonalAccountForUser: vi.fn(async () => ({})),
  resolveUserAccountId: vi.fn(async () => 'acct-1'),
}));

vi.mock('@/lib/db/repositories/contact.repo', () => ({
  getContactById: mocks.getContactById,
  updateContact: vi.fn(),
}));
vi.mock('@/lib/db/repositories/inbox.repo', () => ({
  getConversationById: mocks.getConversationById,
  findOrCreateConversation: mocks.findOrCreateConversation,
  createOutboundMessage: mocks.createOutboundMessage,
  replayPendingStatusesForWamid: mocks.replayPendingStatusesForWamid,
  getMessageById: mocks.getMessageById,
}));
vi.mock('@/lib/db/repositories/whatsapp.repo', () => ({
  getWhatsappConfig: mocks.getWhatsappConfig,
  upsertWhatsappConfig: mocks.upsertWhatsappConfig,
  listMessageTemplatesByName: mocks.listMessageTemplatesByName,
}));
vi.mock('@/lib/db/repositories/flow.repo', () => ({
  pauseActiveFlowRunsForContact: mocks.pauseActiveFlowRunsForContact,
}));
vi.mock('@/lib/whatsapp/encryption', () => ({
  decrypt: vi.fn(() => 'plaintext-token'),
  encrypt: vi.fn(() => 'enc-token'),
  isLegacyFormat: vi.fn(() => false),
}));
vi.mock('@/lib/whatsapp/meta-api', () => ({
  sendTemplateMessage: mocks.sendTemplateMessage,
  sendTextMessage: vi.fn(),
  sendMediaMessage: vi.fn(),
  sendInteractiveButtons: vi.fn(),
  sendInteractiveList: vi.fn(),
}));

import { POST } from './route';

function postContactTemplate(overrides: Record<string, unknown> = {}) {
  return POST(
    new Request('http://localhost/api/whatsapp/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contact_id: 'contact-1',
        message_type: 'template',
        template_name: 'order_update',
        template_language: 'en_US',
        template_message_params: { body: ['Acme', '#1234'] },
        template_params: ['Acme', '#1234'],
        ...overrides,
      }),
    }),
  );
}

describe('POST /api/whatsapp/send — contact_id template path', () => {
  beforeEach(() => {
    callerRole = 'admin';
    mocks.getContactById.mockResolvedValue(CONTACT);
    mocks.findOrCreateConversation.mockResolvedValue({
      conversation: { id: 'conv-new', account_id: 'acct-1', contact_id: 'contact-1' },
      created: true,
    });
    mocks.getConversationById.mockResolvedValue({
      id: 'conv-new',
      account_id: 'acct-1',
      contact_id: 'contact-1',
    });
    mocks.getWhatsappConfig.mockResolvedValue({
      id: 'cfg-1',
      user_id: 'user-1',
      account_id: 'acct-1',
      phone_number_id: 'PNID-1',
      access_token: 'enc-token',
    });
    mocks.listMessageTemplatesByName.mockResolvedValue([]);
    mocks.createOutboundMessage.mockResolvedValue({ id: 'msg-1' });
    mocks.replayPendingStatusesForWamid.mockResolvedValue(0);
    mocks.pauseActiveFlowRunsForContact.mockResolvedValue(0);
    mocks.sendTemplateMessage.mockClear();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('creates a conversation for a contact with none, then sends the template', async () => {
    const res = await postContactTemplate();
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.success).toBe(true);
    expect(json.whatsapp_message_id).toBe('wamid-1');
    expect(json.conversation_id).toBe('conv-new');
    expect(mocks.findOrCreateConversation).toHaveBeenCalledWith(
      'acct-1',
      'user-1',
      'contact-1',
    );
    expect(mocks.sendTemplateMessage).toHaveBeenCalledTimes(1);
    const args = (mocks.sendTemplateMessage.mock.calls[0] as unknown[])[0] as Record<
      string,
      unknown
    >;
    expect(args.to).toBe('15551234567');
    expect(args.templateName).toBe('order_update');
    expect(mocks.createOutboundMessage).toHaveBeenCalledWith(
      'acct-1',
      expect.objectContaining({
        conversationId: 'conv-new',
        contentType: 'template',
        templateName: 'order_update',
        senderType: 'agent',
      }),
    );
  });

  it('reuses an existing conversation instead of creating a duplicate', async () => {
    mocks.findOrCreateConversation.mockResolvedValue({
      conversation: { id: 'conv-existing', account_id: 'acct-1', contact_id: 'contact-1' },
      created: false,
    });
    mocks.getConversationById.mockResolvedValue({
      id: 'conv-existing',
      account_id: 'acct-1',
      contact_id: 'contact-1',
    });

    const res = await postContactTemplate();
    expect(res.status).toBe(200);
    expect((await res.json()).conversation_id).toBe('conv-existing');
    expect(mocks.createOutboundMessage).toHaveBeenCalledWith(
      'acct-1',
      expect.objectContaining({ conversationId: 'conv-existing' }),
    );
  });

  it('reuses the conversation a concurrent request created when the insert hits the unique index', async () => {
    mocks.findOrCreateConversation.mockResolvedValue({
      conversation: { id: 'conv-raced', account_id: 'acct-1', contact_id: 'contact-1' },
      created: false,
    });
    mocks.getConversationById.mockResolvedValue({
      id: 'conv-raced',
      account_id: 'acct-1',
      contact_id: 'contact-1',
    });

    const res = await postContactTemplate();
    expect(res.status).toBe(200);
    expect(mocks.sendTemplateMessage).toHaveBeenCalledTimes(1);
    expect(mocks.createOutboundMessage).toHaveBeenCalledWith(
      'acct-1',
      expect.objectContaining({ conversationId: 'conv-raced' }),
    );
  });

  it('404s when the contact is not in the caller account', async () => {
    mocks.getContactById.mockResolvedValue(null);

    const res = await postContactTemplate();
    const json = await res.json();

    expect(res.status).toBe(404);
    expect(json.error).toMatch(/contact not found/i);
    expect(mocks.sendTemplateMessage).not.toHaveBeenCalled();
  });

  it('400s when neither conversation_id nor contact_id is provided', async () => {
    const res = await POST(
      new Request('http://localhost/api/whatsapp/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message_type: 'template', template_name: 'x' }),
      }),
    );
    expect(res.status).toBe(400);
  });
});

describe('POST /api/whatsapp/send — role enforcement', () => {
  beforeEach(() => {
    callerRole = 'admin';
    mocks.getContactById.mockResolvedValue(CONTACT);
    mocks.findOrCreateConversation.mockResolvedValue({
      conversation: { id: 'conv-existing', account_id: 'acct-1', contact_id: 'contact-1' },
      created: false,
    });
    mocks.getConversationById.mockResolvedValue({
      id: 'conv-existing',
      account_id: 'acct-1',
      contact_id: 'contact-1',
    });
    mocks.getWhatsappConfig.mockResolvedValue({
      id: 'cfg-1',
      user_id: 'user-1',
      account_id: 'acct-1',
      phone_number_id: 'PNID-1',
      access_token: 'enc-token',
    });
    mocks.listMessageTemplatesByName.mockResolvedValue([]);
    mocks.createOutboundMessage.mockResolvedValue({ id: 'msg-1' });
    mocks.sendTemplateMessage.mockClear();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('refuses a viewer with 403 and never reaches Meta', async () => {
    callerRole = 'viewer';
    const res = await postContactTemplate();
    expect(res.status).toBe(403);
    expect(mocks.sendTemplateMessage).not.toHaveBeenCalled();
    expect(mocks.createOutboundMessage).not.toHaveBeenCalled();
  });

  it('allows an agent through', async () => {
    callerRole = 'agent';
    const res = await postContactTemplate();
    expect(res.status).toBe(200);
    expect(mocks.sendTemplateMessage).toHaveBeenCalledTimes(1);
  });
});
