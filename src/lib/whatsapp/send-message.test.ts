import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getConversationById: vi.fn(),
  getMessageById: vi.fn(),
  createOutboundMessage: vi.fn(),
  replayPendingStatusesForWamid: vi.fn(),
  getContactById: vi.fn(),
  updateContact: vi.fn(),
  getWhatsappConfig: vi.fn(),
  upsertWhatsappConfig: vi.fn(),
  pauseActiveFlowRunsForContact: vi.fn(),
  listMessageTemplatesByName: vi.fn(),
  sendTemplateMessage: vi.fn(async () => ({ messageId: 'wamid.1' })),
  sendTextMessage: vi.fn(async () => ({ messageId: 'wamid.text' })),
}));

vi.mock('@/lib/db/repositories/inbox.repo', () => ({
  getConversationById: mocks.getConversationById,
  getMessageById: mocks.getMessageById,
  createOutboundMessage: mocks.createOutboundMessage,
  replayPendingStatusesForWamid: mocks.replayPendingStatusesForWamid,
}));
vi.mock('@/lib/db/repositories/contact.repo', () => ({
  getContactById: mocks.getContactById,
  updateContact: mocks.updateContact,
}));
vi.mock('@/lib/db/repositories/whatsapp.repo', () => ({
  getWhatsappConfig: mocks.getWhatsappConfig,
  upsertWhatsappConfig: mocks.upsertWhatsappConfig,
  listMessageTemplatesByName: mocks.listMessageTemplatesByName,
}));
vi.mock('@/lib/db/repositories/flow.repo', () => ({
  pauseActiveFlowRunsForContact: mocks.pauseActiveFlowRunsForContact,
}));
vi.mock('@/lib/whatsapp/meta-api', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  sendTextMessage: mocks.sendTextMessage,
  sendTemplateMessage: mocks.sendTemplateMessage,
  sendMediaMessage: vi.fn(async () => ({ messageId: 'wamid.media' })),
  sendInteractiveButtons: vi.fn(async () => ({ messageId: 'wamid.btn' })),
  sendInteractiveList: vi.fn(async () => ({ messageId: 'wamid.list' })),
}));
vi.mock('@/lib/whatsapp/encryption', () => ({
  decrypt: (v: string) => v,
  encrypt: (v: string) => v,
  isLegacyFormat: () => false,
}));

import {
  sendMessageToConversation,
  SendMessageError,
  type SendMessageParams,
} from './send-message';

const TEMPLATE_ROW = {
  id: 'tpl-1',
  user_id: 'u-1',
  name: 'order_update',
  category: 'Utility',
  language: 'en',
  body_text: 'Your order {{1}} ships on {{2}}',
  created_at: '2026-01-01T00:00:00Z',
};

async function expectSendError(
  params: SendMessageParams,
  status: number,
  messageMatch?: RegExp,
) {
  await expect(sendMessageToConversation('acct-1', params)).rejects.toBeInstanceOf(
    SendMessageError,
  );
  await sendMessageToConversation('acct-1', params).catch(
    (e: SendMessageError) => {
      expect(e.status).toBe(status);
      if (messageMatch) expect(e.message).toMatch(messageMatch);
    },
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getConversationById.mockResolvedValue({
    id: 'cv-1',
    contact_id: 'ct-1',
  });
  mocks.getContactById.mockResolvedValue({
    id: 'ct-1',
    phone: '+15551234567',
  });
  mocks.getWhatsappConfig.mockResolvedValue({
    id: 'cfg-1',
    user_id: 'u-1',
    phone_number_id: 'pn-1',
    access_token: 'token',
  });
  mocks.listMessageTemplatesByName.mockResolvedValue([TEMPLATE_ROW]);
  mocks.createOutboundMessage.mockResolvedValue({ id: 'msg-1' });
  mocks.replayPendingStatusesForWamid.mockResolvedValue(0);
  mocks.pauseActiveFlowRunsForContact.mockResolvedValue(0);
});

describe('sendMessageToConversation — param validation (pre-DB)', () => {
  const base = { conversationId: 'cv-1' };

  it('requires conversation_id and message_type', async () => {
    await expectSendError({ conversationId: '', messageType: 'text' }, 400);
    await expectSendError({ conversationId: 'cv-1', messageType: '' }, 400);
    expect(mocks.getConversationById).not.toHaveBeenCalled();
  });

  it('rejects an unsupported message_type', async () => {
    await expectSendError(
      { ...base, messageType: 'carrier-pigeon' },
      400,
      /Unsupported message_type/,
    );
    expect(mocks.getConversationById).not.toHaveBeenCalled();
  });

  it('requires content_text for text messages', async () => {
    await expectSendError(
      { ...base, messageType: 'text' },
      400,
      /content_text is required/,
    );
  });

  it('requires template_name for template messages', async () => {
    await expectSendError(
      { ...base, messageType: 'template' },
      400,
      /template_name is required/,
    );
  });

  it('requires media_url for media kinds', async () => {
    for (const kind of ['image', 'video', 'document', 'audio']) {
      await expectSendError(
        { ...base, messageType: kind },
        400,
        /media_url is required/,
      );
    }
  });

  it('rejects an over-long media caption (non-audio)', async () => {
    await expectSendError(
      {
        ...base,
        messageType: 'image',
        mediaUrl: 'https://x/y.jpg',
        contentText: 'a'.repeat(1025),
      },
      400,
      /1024-character limit/,
    );
  });

  it('requires a valid interactive payload for interactive messages', async () => {
    await expectSendError(
      { ...base, messageType: 'interactive' },
      400,
      /payload is required/,
    );
    await expectSendError(
      {
        ...base,
        messageType: 'interactive',
        interactivePayload: {
          kind: 'buttons',
          body: 'Pick one',
          buttons: [
            { id: 'a', title: 'A' },
            { id: 'b', title: 'B' },
            { id: 'c', title: 'C' },
            { id: 'd', title: 'D' },
          ],
        },
      },
      400,
      /at most 3 buttons/,
    );
    await expectSendError(
      {
        ...base,
        messageType: 'interactive',
        interactivePayload: {
          kind: 'buttons',
          body: 'Pick one',
          buttons: [{ id: 'a', title: 'x'.repeat(21) }],
        },
      },
      400,
      /20-character limit/,
    );
  });

  it('allows a long "caption" on audio (audio carries none) — so it reaches the DB', async () => {
    mocks.getConversationById.mockRejectedValueOnce(new Error('reached DB'));
    await expect(
      sendMessageToConversation('acct-1', {
        ...base,
        messageType: 'audio',
        mediaUrl: 'https://x/y.ogg',
        contentText: 'a'.repeat(2000),
      }),
    ).rejects.toThrow('reached DB');
    expect(mocks.getConversationById).toHaveBeenCalledWith('acct-1', 'cv-1');
  });
});

describe('SendMessageError', () => {
  it('carries a machine code and an HTTP status', () => {
    const e = new SendMessageError('meta_error', 'boom', 502);
    expect(e.code).toBe('meta_error');
    expect(e.status).toBe(502);
    expect(e).toBeInstanceOf(Error);
  });
});

describe('sendMessageToConversation — template persistence (#483)', () => {
  it('stores the substituted body when the caller sends no text', async () => {
    const result = await sendMessageToConversation('acct-1', {
      conversationId: 'cv-1',
      messageType: 'template',
      templateName: 'order_update',
      templateParams: ['A123', 'Friday'],
    });
    expect(result.whatsappMessageId).toBe('wamid.1');
    expect(mocks.createOutboundMessage).toHaveBeenCalledWith(
      'acct-1',
      expect.objectContaining({
        contentText: 'Your order A123 ships on Friday',
        lastMessagePreview: 'Your order A123 ships on Friday',
        templateName: 'order_update',
      }),
    );
  });

  it('records which teammate sent the message', async () => {
    await sendMessageToConversation('acct-1', {
      conversationId: 'cv-1',
      messageType: 'template',
      templateName: 'order_update',
      templateMessageParams: { body: ['A1', 'Friday'] },
      senderId: 'user-42',
    });
    expect(mocks.createOutboundMessage).toHaveBeenCalledWith(
      'acct-1',
      expect.objectContaining({ senderId: 'user-42' }),
    );
  });

  it('leaves sender_id empty when no teammate is known', async () => {
    await sendMessageToConversation('acct-1', {
      conversationId: 'cv-1',
      messageType: 'template',
      templateName: 'order_update',
      templateMessageParams: { body: ['A1', 'Friday'] },
    });
    expect(mocks.createOutboundMessage).toHaveBeenCalledWith(
      'acct-1',
      expect.objectContaining({ senderId: null }),
    );
  });

  it('reads body values out of the structured params shape too', async () => {
    await sendMessageToConversation('acct-1', {
      conversationId: 'cv-1',
      messageType: 'template',
      templateName: 'order_update',
      templateMessageParams: { body: ['B456', 'Monday'] },
    });
    expect(mocks.createOutboundMessage).toHaveBeenCalledWith(
      'acct-1',
      expect.objectContaining({ contentText: 'Your order B456 ships on Monday' }),
    );
  });

  it("does not override the composer's pre-rendered text", async () => {
    await sendMessageToConversation('acct-1', {
      conversationId: 'cv-1',
      messageType: 'template',
      templateName: 'order_update',
      templateParams: ['A123', 'Friday'],
      contentText: 'rendered by the composer',
    });
    expect(mocks.createOutboundMessage).toHaveBeenCalledWith(
      'acct-1',
      expect.objectContaining({ contentText: 'rendered by the composer' }),
    );
  });

  it("sends the local row's language when the caller names none", async () => {
    await sendMessageToConversation('acct-1', {
      conversationId: 'cv-1',
      messageType: 'template',
      templateName: 'order_update',
      templateParams: ['A123', 'Friday'],
    });
    expect(mocks.sendTemplateMessage).toHaveBeenCalledWith(
      expect.objectContaining({ language: 'en' }),
    );
  });

  it('leaves content_text null when the account has no local template row', async () => {
    mocks.listMessageTemplatesByName.mockResolvedValue([]);
    await sendMessageToConversation('acct-1', {
      conversationId: 'cv-1',
      messageType: 'template',
      templateName: 'never_synced',
      templateParams: ['A123'],
    });
    expect(mocks.createOutboundMessage).toHaveBeenCalledWith(
      'acct-1',
      expect.objectContaining({ contentText: null, lastMessagePreview: '[template]' }),
    );
  });

  it('stores the header image so the Inbox can render it (#655)', async () => {
    mocks.listMessageTemplatesByName.mockResolvedValue([
      {
        ...TEMPLATE_ROW,
        header_type: 'image',
        header_media_url: 'https://cdn.example.com/banner.png',
      },
    ]);
    await sendMessageToConversation('acct-1', {
      conversationId: 'cv-1',
      messageType: 'template',
      templateName: 'order_update',
      templateParams: ['A123', 'Friday'],
    });
    expect(mocks.createOutboundMessage).toHaveBeenCalledWith(
      'acct-1',
      expect.objectContaining({ mediaUrl: 'https://cdn.example.com/banner.png' }),
    );
  });

  it('stores no media for a template without a media header', async () => {
    await sendMessageToConversation('acct-1', {
      conversationId: 'cv-1',
      messageType: 'template',
      templateName: 'order_update',
      templateParams: ['A123', 'Friday'],
      mediaUrl: 'https://cdn.example.com/ignored.png',
    });
    expect(mocks.createOutboundMessage).toHaveBeenCalledWith(
      'acct-1',
      expect.objectContaining({ mediaUrl: null }),
    );
  });
});

const BSUID = 'US.13491208655302741918';

describe('sendMessageToConversation — BSUID recipients (#519)', () => {
  it('sends to the BSUID when the contact has no phone number', async () => {
    mocks.getContactById.mockResolvedValue({
      id: 'ct-1',
      phone: '',
      wa_user_id: BSUID,
    });
    await sendMessageToConversation('acct-1', {
      conversationId: 'cv-1',
      messageType: 'text',
      contentText: 'hi',
    });
    expect(mocks.sendTextMessage).toHaveBeenCalledWith(
      expect.objectContaining({ to: BSUID }),
    );
  });

  it('still prefers the phone number when the contact has both', async () => {
    mocks.getContactById.mockResolvedValue({
      id: 'ct-1',
      phone: '+15551234567',
      wa_user_id: BSUID,
    });
    await sendMessageToConversation('acct-1', {
      conversationId: 'cv-1',
      messageType: 'text',
      contentText: 'hi',
    });
    expect(mocks.sendTextMessage).toHaveBeenCalledWith(
      expect.objectContaining({ to: '15551234567' }),
    );
  });

  it('falls back to the BSUID when the stored phone is unusable', async () => {
    mocks.getContactById.mockResolvedValue({
      id: 'ct-1',
      phone: 'not-a-number',
      wa_user_id: BSUID,
    });
    await sendMessageToConversation('acct-1', {
      conversationId: 'cv-1',
      messageType: 'text',
      contentText: 'hi',
    });
    expect(mocks.sendTextMessage).toHaveBeenCalledWith(
      expect.objectContaining({ to: BSUID }),
    );
  });

  it('400s when the contact has neither a usable phone nor a BSUID', async () => {
    mocks.getContactById.mockResolvedValue({ id: 'ct-1', phone: '' });
    await expect(
      sendMessageToConversation('acct-1', {
        conversationId: 'cv-1',
        messageType: 'text',
        contentText: 'hi',
      }),
    ).rejects.toThrow(/no phone number or WhatsApp user ID/);
  });

  it('ignores a wa_user_id that is not BSUID-shaped', async () => {
    mocks.getContactById.mockResolvedValue({
      id: 'ct-1',
      phone: '',
      wa_user_id: 'garbage',
    });
    await expect(
      sendMessageToConversation('acct-1', {
        conversationId: 'cv-1',
        messageType: 'text',
        contentText: 'hi',
      }),
    ).rejects.toThrow(/no phone number or WhatsApp user ID/);
  });
});

describe('sendMessageToConversation — statuses that beat the insert', () => {
  it('applies any status Meta delivered before the row existed', async () => {
    await sendMessageToConversation('acct-1', {
      conversationId: 'cv-1',
      messageType: 'text',
      contentText: 'hi',
    });
    expect(mocks.replayPendingStatusesForWamid).toHaveBeenCalledTimes(1);
    expect(mocks.replayPendingStatusesForWamid).toHaveBeenCalledWith(
      'acct-1',
      'wamid.text',
    );
  });
});
