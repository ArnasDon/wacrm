import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => ({
  runAutomationsForTrigger: vi.fn(),
  resumeAwaitingReply: vi.fn(),
  dispatchInboundToFlows: vi.fn(),
  dispatchInboundToAiReply: vi.fn(),
  dispatchAccountWebhookEvent: vi.fn(),
  publishRealtimeEvent: vi.fn(),
  findWhatsappConfigsByPhoneNumberId: vi.fn(),
  markWhatsappConfigRegisteredFromInbound: vi.fn(),
  findBroadcastRecipientsByWamid: vi.fn(),
  findLatestBroadcastRecipientForContact: vi.fn(),
  transitionBroadcastRecipientStatus: vi.fn(),
  findContactByPhone: vi.fn(),
  findContactByWaUserId: vi.fn(),
  createContact: vi.fn(),
  updateContact: vi.fn(),
  captureReferralSourceAtomic: vi.fn(),
  findOrCreateConversation: vi.fn(),
  getMessageByWamid: vi.fn(),
  insertInboundMessageIdempotent: vi.fn(),
  claimFirstInboundAt: vi.fn(),
  bumpConversationOnInbound: vi.fn(),
  reopenClosedConversation: vi.fn(),
  bufferPendingMessageStatus: vi.fn(),
  updateMessageStatusByWamid: vi.fn(),
  upsertMessageReaction: vi.fn(),
  removeMessageReaction: vi.fn(),
  state: {
    firstInboundUnclaimed: true,
    firstInboundClaims: 0,
    afterCallbacks: [] as (() => Promise<void> | void)[],
    automationStarted: 0,
    automationCompleted: 0,
    mirrorInboundMedia: true as boolean | undefined,
    storageUploads: [] as { path: string; contentType: string }[],
    storageUploadError: null as Error | null,
    configRegisteredAt: '2026-01-01T00:00:00.000Z' as string | null,
  },
}));

vi.mock('next/server', () => ({
  after: (cb: () => Promise<void> | void) => {
    h.state.afterCallbacks.push(cb);
  },
  NextResponse: {
    json: (body: unknown, init?: { status?: number }) => ({ body, init }),
  },
}));

vi.mock('@/lib/db/repositories/whatsapp.repo', () => ({
  findWhatsappConfigsByPhoneNumberId: h.findWhatsappConfigsByPhoneNumberId,
  listAllWhatsappConfigsForVerify: vi.fn(async () => []),
  upgradeWhatsappVerifyToken: vi.fn(async () => {}),
  saveWhatsappAppSecretBinding: vi.fn(async () => {}),
  markWhatsappConfigRegisteredFromInbound: h.markWhatsappConfigRegisteredFromInbound,
}));

vi.mock('@/lib/db/repositories/broadcast.repo', () => ({
  findBroadcastRecipientsByWamid: h.findBroadcastRecipientsByWamid,
  findLatestBroadcastRecipientForContact: h.findLatestBroadcastRecipientForContact,
  transitionBroadcastRecipientStatus: h.transitionBroadcastRecipientStatus,
}));

vi.mock('@/lib/db/repositories/contact.repo', () => ({
  findContactByPhone: h.findContactByPhone,
  findContactByWaUserId: h.findContactByWaUserId,
  createContact: h.createContact,
  updateContact: h.updateContact,
  captureReferralSourceAtomic: h.captureReferralSourceAtomic,
}));

vi.mock('@/lib/db/repositories/inbox.repo', () => ({
  findOrCreateConversation: h.findOrCreateConversation,
  getMessageByWamid: h.getMessageByWamid,
  insertInboundMessageIdempotent: h.insertInboundMessageIdempotent,
  claimFirstInboundAt: h.claimFirstInboundAt,
  bumpConversationOnInbound: h.bumpConversationOnInbound,
  reopenClosedConversation: h.reopenClosedConversation,
  bufferPendingMessageStatus: h.bufferPendingMessageStatus,
  updateMessageStatusByWamid: h.updateMessageStatusByWamid,
  upsertMessageReaction: h.upsertMessageReaction,
  removeMessageReaction: h.removeMessageReaction,
}));

vi.mock('@/lib/realtime/bus', () => ({
  publishRealtimeEvent: h.publishRealtimeEvent,
}));

vi.mock('@/lib/storage/cloudinary-mirror', () => ({
  createCloudinaryMirrorStorage: () => ({
    from: (bucket: string) => ({
      upload: async (
        path: string,
        _body: Buffer,
        options: { contentType: string },
      ) => {
        h.state.storageUploads.push({
          bucket,
          path,
          contentType: options.contentType,
        } as unknown as { path: string; contentType: string });
        if (h.state.storageUploadError) {
          return { error: { message: h.state.storageUploadError.message } };
        }
        return { error: null };
      },
    }),
  }),
}));

vi.mock('@/lib/whatsapp/encryption', () => ({
  decrypt: () => 'plain-token',
  encrypt: (v: string) => v,
  isLegacyFormat: () => false,
}));

vi.mock('@/lib/whatsapp/meta-api', () => ({
  getMediaUrl: vi.fn(),
  downloadMedia: vi.fn(),
}));

vi.mock('@/lib/whatsapp/webhook-signature', () => ({
  verifyMetaWebhookSignature: () => ({ secret: 'app-secret', hasOtherApps: false }),
}));

vi.mock('@/lib/whatsapp/template-webhook', () => ({
  isTemplateWebhookField: (field: string) =>
    field.startsWith('message_template_'),
  handleTemplateWebhookChange: vi.fn(),
}));

vi.mock('@/lib/automations/engine', () => ({
  runAutomationsForTrigger: h.runAutomationsForTrigger,
  resumeAwaitingReply: h.resumeAwaitingReply,
}));

vi.mock('@/lib/flows/engine', () => ({
  dispatchInboundToFlows: h.dispatchInboundToFlows,
}));

vi.mock('@/lib/ai/auto-reply', () => ({
  dispatchInboundToAiReply: h.dispatchInboundToAiReply,
}));

vi.mock('@/lib/webhooks/deliver', () => ({
  dispatchAccountWebhookEvent: h.dispatchAccountWebhookEvent,
}));

import { POST } from './route';
import { getMediaUrl, downloadMedia } from '@/lib/whatsapp/meta-api';
import { handleTemplateWebhookChange } from '@/lib/whatsapp/template-webhook';
import { MAX_WEBHOOK_BODY_BYTES } from '@/lib/whatsapp/webhook-body';

const mockGetMediaUrl = vi.mocked(getMediaUrl);
const mockDownloadMedia = vi.mocked(downloadMedia);

const TEXT_MESSAGE = {
  id: 'wamid.TEST1',
  from: '15551230000',
  timestamp: '1700000000',
  type: 'text',
  text: { body: 'hello' },
};

const LEGACY_CONTACTS = [{ wa_id: '15551230000', profile: { name: 'Ada' } }];

function signedPost(body: BodyInit) {
  return new Request('http://localhost/api/whatsapp/webhook', {
    method: 'POST',
    headers: { 'x-hub-signature-256': 'sha256=stub' },
    body,
  });
}

function inboundRequest(
  message: Record<string, unknown> = TEXT_MESSAGE,
  contacts: Record<string, unknown>[] = LEGACY_CONTACTS,
) {
  const body = {
    entry: [
      {
        changes: [
          {
            field: 'messages',
            value: {
              metadata: { phone_number_id: 'pn-1' },
              contacts,
              messages: [message],
            },
          },
        ],
      },
    ],
  };
  return signedPost(JSON.stringify(body));
}

async function runWebhook(
  message?: Record<string, unknown>,
  contacts?: Record<string, unknown>[],
) {
  const res = await POST(inboundRequest(message, contacts));
  for (const cb of h.state.afterCallbacks.splice(0)) await cb();
  return res;
}

async function runStatusWebhook(status: Record<string, unknown>) {
  const body = {
    entry: [
      {
        changes: [
          {
            field: 'messages',
            value: {
              metadata: { phone_number_id: 'pn-1' },
              statuses: [status],
            },
          },
        ],
      },
    ],
  };
  const res = await POST(signedPost(JSON.stringify(body)));
  for (const cb of h.state.afterCallbacks.splice(0)) await cb();
  return res;
}

beforeEach(() => {
  vi.clearAllMocks();
  h.state.firstInboundUnclaimed = true;
  h.state.firstInboundClaims = 0;
  h.state.afterCallbacks = [];
  h.state.automationStarted = 0;
  h.state.automationCompleted = 0;
  h.state.mirrorInboundMedia = true;
  h.state.storageUploads = [];
  h.state.storageUploadError = null;
  h.state.configRegisteredAt = '2026-01-01T00:00:00.000Z';

  h.findWhatsappConfigsByPhoneNumberId.mockImplementation(async () => [
    {
      id: 'cfg-1',
      account_id: 'acc-1',
      user_id: 'user-1',
      access_token: 'enc',
      registered_at: h.state.configRegisteredAt,
      mirror_inbound_media: h.state.mirrorInboundMedia,
    },
  ]);
  h.markWhatsappConfigRegisteredFromInbound.mockResolvedValue(true);
  h.findBroadcastRecipientsByWamid.mockResolvedValue([]);
  h.findLatestBroadcastRecipientForContact.mockResolvedValue(null);
  h.transitionBroadcastRecipientStatus.mockResolvedValue(null);
  h.findContactByPhone.mockResolvedValue({
    id: 'contact-1',
    name: 'Ada',
    phone: '15551230000',
    wa_user_id: null,
    wa_parent_user_id: null,
    wa_username: null,
    referral_source: null,
  });
  h.findContactByWaUserId.mockResolvedValue(null);
  h.createContact.mockImplementation(
    async (accountId: string, _userId: string, input: Record<string, unknown>) => ({
      id: 'contact-new',
      account_id: accountId,
      phone: input.phone ?? '',
      name: input.name ?? null,
      wa_user_id: input.waUserId ?? null,
      wa_parent_user_id: input.waParentUserId ?? null,
      wa_username: input.waUsername ?? null,
      referral_source: null,
    }),
  );
  h.updateContact.mockImplementation(
    async (_accountId: string, id: string, patch: Record<string, unknown>) => ({
      id,
      ...patch,
    }),
  );
  h.captureReferralSourceAtomic.mockResolvedValue(true);
  h.findOrCreateConversation.mockResolvedValue({
    created: false,
    conversation: { id: 'conv-1', unread_count: 0, account_id: 'acc-1' },
  });
  h.getMessageByWamid.mockResolvedValue(null);
  h.insertInboundMessageIdempotent.mockResolvedValue({
    created: true,
    message: { id: 'msg-1', conversation_id: 'conv-1' },
  });
  h.claimFirstInboundAt.mockImplementation(async () => {
    h.state.firstInboundClaims++;
    const won = h.state.firstInboundUnclaimed;
    h.state.firstInboundUnclaimed = false;
    return won;
  });
  h.bumpConversationOnInbound.mockResolvedValue({
    id: 'conv-1',
    unread_count: 1,
    account_id: 'acc-1',
  });
  h.reopenClosedConversation.mockResolvedValue(false);
  h.bufferPendingMessageStatus.mockResolvedValue(undefined);
  h.updateMessageStatusByWamid.mockResolvedValue(null);
  h.upsertMessageReaction.mockResolvedValue({});
  h.removeMessageReaction.mockResolvedValue(false);

  mockGetMediaUrl.mockResolvedValue({
    url: 'https://lookaside.fbsbx.com/whatsapp/abc',
    mimeType: 'image/jpeg',
    fileSize: 2048,
  });
  mockDownloadMedia.mockResolvedValue({
    buffer: Buffer.alloc(2048),
    contentType: 'image/jpeg',
  });
  h.dispatchInboundToFlows.mockResolvedValue({ consumed: false });
  h.resumeAwaitingReply.mockResolvedValue(false);
  h.dispatchInboundToAiReply.mockResolvedValue(undefined);
  h.dispatchAccountWebhookEvent.mockResolvedValue(undefined);
  h.runAutomationsForTrigger.mockImplementation(() => {
    h.state.automationStarted++;
    return new Promise<void>((resolve) => {
      setTimeout(() => {
        h.state.automationCompleted++;
        resolve();
      }, 0);
    });
  });
});

describe('inbound webhook: idempotent insert (#367)', () => {
  it('a genuine first delivery persists once and fans out downstream', async () => {
    await runWebhook();

    expect(h.insertInboundMessageIdempotent).toHaveBeenCalledTimes(1);
    expect(h.bumpConversationOnInbound).toHaveBeenCalledTimes(1);
    expect(h.publishRealtimeEvent).toHaveBeenCalledWith(
      expect.objectContaining({ accountId: 'acc-1', table: 'messages', eventType: 'INSERT' }),
    );
    expect(h.dispatchInboundToFlows).toHaveBeenCalledTimes(1);
    expect(h.dispatchAccountWebhookEvent).toHaveBeenCalledTimes(1);
  });

  it('a replayed delivery is a no-op: no unread bump, no fan-out', async () => {
    h.insertInboundMessageIdempotent.mockResolvedValue({
      created: false,
      message: { id: 'msg-1', conversation_id: 'conv-1' },
    });

    await runWebhook();

    expect(h.insertInboundMessageIdempotent).toHaveBeenCalledTimes(1);
    expect(h.bumpConversationOnInbound).not.toHaveBeenCalled();
    expect(h.publishRealtimeEvent).not.toHaveBeenCalled();
    expect(h.dispatchInboundToFlows).not.toHaveBeenCalled();
    expect(h.runAutomationsForTrigger).not.toHaveBeenCalled();
    expect(h.dispatchInboundToAiReply).not.toHaveBeenCalled();
    expect(h.dispatchAccountWebhookEvent).not.toHaveBeenCalled();
  });
});

describe('inbound webhook: registration inferred from delivery (#775)', () => {
  it('marks a number registered when Meta delivers its first message and wacrm never registered it', async () => {
    h.state.configRegisteredAt = null

    await runWebhook();

    expect(h.markWhatsappConfigRegisteredFromInbound).toHaveBeenCalledWith(
      'acc-1',
      'cfg-1',
      expect.any(Date),
    );
    expect(h.insertInboundMessageIdempotent).toHaveBeenCalledTimes(1);
  });

  it('leaves an already registered number alone', async () => {
    await runWebhook();

    expect(h.markWhatsappConfigRegisteredFromInbound).not.toHaveBeenCalled();
  });
});

describe('inbound webhook: atomic unread bump (#369)', () => {
  it('increments unread through the atomic repository helper', async () => {
    await runWebhook();

    expect(h.bumpConversationOnInbound).toHaveBeenCalledTimes(1);
    expect(h.bumpConversationOnInbound).toHaveBeenCalledWith(
      'acc-1',
      'conv-1',
      'hello',
      expect.any(Date),
    );
  });
});

describe('inbound webhook: template quick-reply buttons (#478)', () => {
  const templateButtonTap = {
    id: 'wamid.BTN1',
    from: '15551230000',
    timestamp: '1700000000',
    type: 'button',
    button: { text: 'Yes, interested', payload: 'YES_INTERESTED' },
    context: { id: 'wamid.BROADCAST1' },
  };

  it('stores the tap as an interactive reply, not an unsupported message', async () => {
    await runWebhook(templateButtonTap);

    expect(h.insertInboundMessageIdempotent).toHaveBeenCalledWith(
      'acc-1',
      expect.objectContaining({
        contentType: 'interactive',
        contentText: 'Yes, interested',
        interactiveReplyId: 'YES_INTERESTED',
        replyToMessageId: null,
      }),
    );
  });

  it('routes the tap to flows and fires the interactive_reply trigger', async () => {
    await runWebhook(templateButtonTap);

    expect(h.dispatchInboundToFlows).toHaveBeenCalledWith(
      expect.objectContaining({
        message: {
          kind: 'interactive_reply',
          reply_id: 'YES_INTERESTED',
          reply_title: 'Yes, interested',
          meta_message_id: 'wamid.BTN1',
        },
      }),
    );
    const triggers = h.runAutomationsForTrigger.mock.calls.map(
      (call) => (call[0] as { triggerType: string }).triggerType,
    );
    expect(triggers).toContain('interactive_reply');
    expect(h.dispatchInboundToAiReply).not.toHaveBeenCalled();
  });

  it('falls back to the label when the template button carries no payload', async () => {
    await runWebhook({
      ...templateButtonTap,
      button: { text: 'Track my order' },
    });

    expect(h.insertInboundMessageIdempotent).toHaveBeenCalledWith(
      'acc-1',
      expect.objectContaining({
        contentType: 'interactive',
        contentText: 'Track my order',
        interactiveReplyId: 'Track my order',
      }),
    );
  });
});

describe("inbound webhook: unsupported messages keep Meta's reason", () => {
  const unsupported = {
    id: 'wamid.UNSUP1',
    from: '15551230000',
    timestamp: '1700000000',
    type: 'unsupported',
    errors: [
      {
        code: 131051,
        title: 'Unsupported message type',
        message: 'Message type is not currently supported.',
        error_data: { details: 'Message type is not currently supported.' },
      },
    ],
  };

  it('stores the reason in the text and in the error columns', async () => {
    await runWebhook(unsupported);

    expect(h.insertInboundMessageIdempotent).toHaveBeenCalledWith(
      'acc-1',
      expect.objectContaining({
        contentText:
          '[Unsupported message type: unsupported — Message type is not currently supported.]',
        errorCode: 131051,
        errorTitle: 'Unsupported message type',
        errorDetails: 'Message type is not currently supported.',
      }),
    );
  });

  it('falls back to the bare placeholder when Meta sends no errors', async () => {
    await runWebhook({ ...unsupported, errors: undefined });

    expect(h.insertInboundMessageIdempotent).toHaveBeenCalledWith(
      'acc-1',
      expect.objectContaining({
        contentText: '[Unsupported message type: unsupported]',
        errorCode: null,
        errorTitle: null,
        errorDetails: null,
      }),
    );
  });

  it('leaves the error columns null for an ordinary text message', async () => {
    await runWebhook();

    expect(h.insertInboundMessageIdempotent).toHaveBeenCalledWith(
      'acc-1',
      expect.objectContaining({
        errorCode: null,
        errorTitle: null,
        errorDetails: null,
      }),
    );
  });
});

describe('inbound webhook: inbound media is mirrored (#466)', () => {
  const IMAGE_MESSAGE = {
    id: 'wamid.IMG1',
    from: '15551230000',
    timestamp: '1700000000',
    type: 'image',
    image: { id: '1234567890123456', mime_type: 'image/jpeg', caption: 'hi' },
  };

  it('stores a durable bucket URL instead of the expiring proxy path', async () => {
    await runWebhook(IMAGE_MESSAGE);

    expect(h.state.storageUploads).toHaveLength(1);
    expect(h.state.storageUploads[0].path).toBe(
      'account-acc-1/inbound/1234567890123456-image-1700000000.jpg',
    );
    expect(h.insertInboundMessageIdempotent).toHaveBeenCalledWith(
      'acc-1',
      expect.objectContaining({
        mediaUrl:
          '/api/media/chat-media/account-acc-1/inbound/1234567890123456-image-1700000000.jpg',
        mediaType: 'image/jpeg',
      }),
    );
  });

  it('falls back to the proxy URL when the upload is refused', async () => {
    h.state.storageUploadError = new Error('mime type not supported');

    await runWebhook(IMAGE_MESSAGE);

    expect(h.insertInboundMessageIdempotent).toHaveBeenCalledWith(
      'acc-1',
      expect.objectContaining({
        mediaUrl: '/api/whatsapp/media/1234567890123456',
        mediaType: 'image/jpeg',
      }),
    );
  });

  it('falls back to the proxy URL when the download from Meta throws', async () => {
    mockDownloadMedia.mockRejectedValueOnce(new Error('Media download failed: 404'));

    await runWebhook(IMAGE_MESSAGE);

    expect(h.insertInboundMessageIdempotent).toHaveBeenCalledWith(
      'acc-1',
      expect.objectContaining({
        mediaUrl: '/api/whatsapp/media/1234567890123456',
      }),
    );
  });

  it('skips media larger than the bucket accepts, without downloading it', async () => {
    mockGetMediaUrl.mockResolvedValue({
      url: 'https://lookaside.fbsbx.com/whatsapp/big',
      mimeType: 'application/pdf',
      fileSize: 40 * 1024 * 1024,
    });

    await runWebhook({
      id: 'wamid.DOC1',
      from: '15551230000',
      timestamp: '1700000000',
      type: 'document',
      document: { id: '999', mime_type: 'application/pdf', filename: 'huge.pdf' },
    });

    expect(mockDownloadMedia).not.toHaveBeenCalled();
    expect(h.state.storageUploads).toHaveLength(0);
    expect(h.insertInboundMessageIdempotent).toHaveBeenCalledWith(
      'acc-1',
      expect.objectContaining({
        mediaUrl: '/api/whatsapp/media/999',
        mediaType: 'application/pdf',
      }),
    );
  });

  it("names the object after a document's own filename", async () => {
    mockGetMediaUrl.mockResolvedValue({
      url: 'https://lookaside.fbsbx.com/whatsapp/doc',
      mimeType: 'application/pdf',
      fileSize: 4096,
    });
    mockDownloadMedia.mockResolvedValue({
      buffer: Buffer.alloc(4096),
      contentType: 'application/pdf',
    });

    await runWebhook({
      id: 'wamid.DOC2',
      from: '15551230000',
      timestamp: '1700000000',
      type: 'document',
      document: {
        id: '1234567890123456',
        mime_type: 'application/pdf',
        filename: 'invoice.pdf',
        caption: 'have a look',
      },
    });

    expect(h.state.storageUploads[0].path).toBe(
      'account-acc-1/inbound/1234567890123456-invoice.pdf',
    );
  });

  it('does not mirror when the account has opted out', async () => {
    h.state.mirrorInboundMedia = false;

    await runWebhook(IMAGE_MESSAGE);

    expect(mockDownloadMedia).not.toHaveBeenCalled();
    expect(h.state.storageUploads).toHaveLength(0);
    expect(h.insertInboundMessageIdempotent).toHaveBeenCalledWith(
      'acc-1',
      expect.objectContaining({
        mediaUrl: '/api/whatsapp/media/1234567890123456',
        mediaType: 'image/jpeg',
      }),
    );
  });

  it('mirrors when the column is absent', async () => {
    h.state.mirrorInboundMedia = undefined;

    await runWebhook(IMAGE_MESSAGE);

    expect(h.state.storageUploads).toHaveLength(1);
  });

  it('leaves text messages alone', async () => {
    await runWebhook();

    expect(mockGetMediaUrl).not.toHaveBeenCalled();
    expect(h.state.storageUploads).toHaveLength(0);
    expect(h.insertInboundMessageIdempotent).toHaveBeenCalledWith(
      'acc-1',
      expect.objectContaining({ mediaType: null }),
    );
  });
});

describe('inbound webhook: after() awaits automations (#368)', () => {
  it('every triggered automation settles before the after() callback resolves', async () => {
    await runWebhook();

    expect(h.state.automationStarted).toBe(3);
    expect(h.state.automationCompleted).toBe(3);
  });
});

const USERNAME_ONLY_MESSAGE = {
  id: 'wamid.BSUID1',
  from_user_id: 'US.13491208655302741918',
  from_parent_user_id: 'US.ENT.11815799212886844830',
  timestamp: '1700000000',
  type: 'text',
  text: { body: 'does it come in another color?' },
};

const USERNAME_ONLY_CONTACTS = [
  {
    profile: { name: 'Sheena Nelson', username: 'realsheenanelson' },
    user_id: 'US.13491208655302741918',
    parent_user_id: 'US.ENT.11815799212886844830',
  },
];

describe('inbound webhook: business-scoped user IDs (#519)', () => {
  it('creates ONE contact keyed on the BSUID when Meta sends no phone', async () => {
    h.findContactByWaUserId.mockResolvedValue(null);
    h.findContactByPhone.mockResolvedValue(null);

    await runWebhook(USERNAME_ONLY_MESSAGE, USERNAME_ONLY_CONTACTS);

    expect(h.createContact).toHaveBeenCalledWith('acc-1', 'user-1', {
      phone: '',
      waUserId: 'US.13491208655302741918',
      waParentUserId: 'US.ENT.11815799212886844830',
      waUsername: 'realsheenanelson',
      name: 'Sheena Nelson',
    });
    expect(h.insertInboundMessageIdempotent).toHaveBeenCalledTimes(1);
  });

  it('never looks the sender up by phone when there is no phone', async () => {
    h.findContactByWaUserId.mockResolvedValue(null);

    await runWebhook(USERNAME_ONLY_MESSAGE, USERNAME_ONLY_CONTACTS);

    expect(h.findContactByPhone).not.toHaveBeenCalled();
  });

  it('reuses the existing contact on the SECOND message from the same BSUID', async () => {
    h.findContactByWaUserId.mockResolvedValue({
      id: 'contact-bsuid',
      name: 'Sheena Nelson',
      phone: '',
      wa_user_id: 'US.13491208655302741918',
      wa_parent_user_id: 'US.ENT.11815799212886844830',
      wa_username: 'realsheenanelson',
      referral_source: null,
    });

    await runWebhook(
      { ...USERNAME_ONLY_MESSAGE, id: 'wamid.BSUID2' },
      USERNAME_ONLY_CONTACTS,
    );

    expect(h.createContact).not.toHaveBeenCalled();
    expect(h.updateContact).not.toHaveBeenCalled();
  });

  it('backfills the BSUID onto a contact we already knew by phone', async () => {
    h.findContactByPhone.mockResolvedValue({
      id: 'contact-1',
      name: 'Pablo',
      phone: '16505551234',
      wa_user_id: null,
      wa_parent_user_id: null,
      wa_username: null,
      referral_source: null,
    });

    await runWebhook(
      {
        id: 'wamid.BOTH',
        from: '16505551234',
        from_user_id: 'US.13491208655302741918',
        timestamp: '1700000000',
        type: 'text',
        text: { body: 'hi' },
      },
      [
        {
          profile: { name: 'Pablo', username: 'pablomorales' },
          wa_id: '16505551234',
          user_id: 'US.13491208655302741918',
        },
      ],
    );

    expect(h.createContact).not.toHaveBeenCalled();
    expect(h.updateContact).toHaveBeenCalledWith('acc-1', 'contact-1', {
      waUserId: 'US.13491208655302741918',
      waUsername: 'pablomorales',
    });
  });

  it('fills in the phone once Meta finally discloses it', async () => {
    h.findContactByWaUserId.mockResolvedValue({
      id: 'contact-bsuid',
      name: 'Sheena Nelson',
      phone: '',
      wa_user_id: 'US.13491208655302741918',
      wa_parent_user_id: 'US.ENT.11815799212886844830',
      wa_username: 'realsheenanelson',
      referral_source: null,
    });

    await runWebhook(
      { ...USERNAME_ONLY_MESSAGE, id: 'wamid.BSUID3', from: '16505551234' },
      USERNAME_ONLY_CONTACTS,
    );

    expect(h.updateContact).toHaveBeenCalledWith('acc-1', 'contact-bsuid', {
      phone: '16505551234',
    });
  });

  it('drops a delivery that carries neither key rather than inventing a contact', async () => {
    const res = await runWebhook(
      {
        id: 'wamid.ANON',
        timestamp: '1700000000',
        type: 'text',
        text: { body: 'who am i' },
      },
      [{ profile: { name: 'Nobody' } }],
    );

    expect(h.createContact).not.toHaveBeenCalled();
    expect(h.insertInboundMessageIdempotent).not.toHaveBeenCalled();
    expect(
      (res as unknown as { init?: { status?: number } }).init?.status,
    ).toBe(200);
  });

  it('leaves the legacy phone-only payload behaving exactly as before', async () => {
    await runWebhook();

    expect(h.findContactByPhone).toHaveBeenCalledWith('acc-1', '15551230000');
    expect(h.createContact).not.toHaveBeenCalled();
    expect(h.updateContact).not.toHaveBeenCalled();
    expect(h.insertInboundMessageIdempotent).toHaveBeenCalledTimes(1);
  });
});

describe('inbound webhook: contact name backfill (#519 regression guard)', () => {
  it('never overwrites an edited name with the phone number', async () => {
    h.findContactByPhone.mockResolvedValue({
      id: 'contact-1',
      name: 'Ada (VIP, calls Mondays)',
      phone: '15551230000',
      wa_user_id: null,
      wa_parent_user_id: null,
      wa_username: null,
      referral_source: null,
    });

    await runWebhook(TEXT_MESSAGE, [{ wa_id: '15551230000', profile: {} }]);

    expect(h.updateContact).not.toHaveBeenCalled();
  });

  it('keeps a saved name when the WhatsApp profile name differs', async () => {
    h.findContactByPhone.mockResolvedValue({
      id: 'contact-1',
      name: 'Ada (VIP, calls Mondays)',
      phone: '15551230000',
      wa_user_id: null,
      wa_parent_user_id: null,
      wa_username: null,
      referral_source: null,
    });

    await runWebhook();

    expect(h.updateContact).not.toHaveBeenCalled();
  });

  it('keeps a saved name while still recording the WhatsApp user id', async () => {
    h.findContactByPhone.mockResolvedValue({
      id: 'contact-1',
      name: 'Ada (VIP, calls Mondays)',
      phone: '15551230000',
      wa_user_id: null,
      wa_parent_user_id: null,
      wa_username: null,
      referral_source: null,
    });

    await runWebhook(
      { ...TEXT_MESSAGE, from_user_id: 'US.13491208655302741918' },
      LEGACY_CONTACTS,
    );

    expect(h.updateContact).toHaveBeenCalledWith('acc-1', 'contact-1', {
      waUserId: 'US.13491208655302741918',
    });
  });

  it('names a contact that only had its phone number as a name', async () => {
    h.findContactByPhone.mockResolvedValue({
      id: 'contact-1',
      name: '+1 555 123 0000',
      phone: '15551230000',
      wa_user_id: null,
      wa_parent_user_id: null,
      wa_username: null,
      referral_source: null,
    });

    await runWebhook();

    expect(h.updateContact).toHaveBeenCalledWith('acc-1', 'contact-1', {
      name: 'Ada',
    });
  });

  it('names a contact saved without a name', async () => {
    h.findContactByPhone.mockResolvedValue({
      id: 'contact-1',
      name: null,
      phone: '15551230000',
      wa_user_id: null,
      wa_parent_user_id: null,
      wa_username: null,
      referral_source: null,
    });

    await runWebhook();

    expect(h.updateContact).toHaveBeenCalledWith('acc-1', 'contact-1', {
      name: 'Ada',
    });
  });

  it('does adopt a username when that is all Meta gives us', async () => {
    h.findContactByPhone.mockResolvedValue({
      id: 'contact-1',
      name: '15551230000',
      phone: '15551230000',
      wa_user_id: null,
      wa_parent_user_id: null,
      wa_username: null,
      referral_source: null,
    });

    await runWebhook(TEXT_MESSAGE, [
      { wa_id: '15551230000', profile: { username: 'ada' } },
    ]);

    expect(h.updateContact).toHaveBeenCalledWith('acc-1', 'contact-1', {
      name: 'ada',
      waUsername: 'ada',
    });
  });
});

describe('inbound webhook: Click-to-WhatsApp referral source (#725)', () => {
  const REFERRAL_MESSAGE = {
    ...TEXT_MESSAGE,
    referral: {
      source_type: 'ad',
      source_id: '120200000000000',
      source_url: 'https://fb.me/3cr4Wqqkv',
      headline: 'Spring sale',
      ctwa_clid: 'ARAkLkA8rmlFeiCktEJQ',
    },
  };

  it('stores the referral as the first-touch source', async () => {
    await runWebhook(REFERRAL_MESSAGE);

    expect(h.captureReferralSourceAtomic).toHaveBeenCalledWith(
      'acc-1',
      'contact-1',
      {
        source_type: 'ad',
        source_id: '120200000000000',
        source_url: 'https://fb.me/3cr4Wqqkv',
        headline: 'Spring sale',
        ctwa_clid: 'ARAkLkA8rmlFeiCktEJQ',
      },
      new Date('2023-11-14T22:13:20.000Z'),
    );
  });

  it('leaves an existing first-touch source alone', async () => {
    h.findContactByPhone.mockResolvedValue({
      id: 'contact-1',
      name: 'Ada',
      phone: '15551230000',
      referral_source: { source_type: 'post', headline: 'Earlier post' },
    });

    await runWebhook(REFERRAL_MESSAGE);

    expect(h.captureReferralSourceAtomic).not.toHaveBeenCalled();
  });

  it('writes nothing for a message without a referral', async () => {
    await runWebhook();

    expect(h.captureReferralSourceAtomic).not.toHaveBeenCalled();
  });
});

describe('template-lifecycle webhooks: WABA id is threaded to the handler (#534)', () => {
  it('passes entry.id as wabaId so an unknown template can be stubbed for the right account', async () => {
    const value = {
      event: 'APPROVED',
      message_template_id: '4242',
      message_template_name: 'created_in_meta',
      message_template_language: 'en_US',
    };
    const body = {
      entry: [
        {
          id: 'WABA-1',
          changes: [{ field: 'message_template_status_update', value }],
        },
      ],
    };

    await POST(signedPost(JSON.stringify(body)));
    for (const cb of h.state.afterCallbacks.splice(0)) await cb();

    const mockHandle = vi.mocked(handleTemplateWebhookChange);
    expect(mockHandle).toHaveBeenCalledTimes(1);
    expect(mockHandle.mock.calls[0][0]).toEqual({
      field: 'message_template_status_update',
      value,
      wabaId: 'WABA-1',
      signer: { secret: 'app-secret', hasOtherApps: false },
    });
    expect(h.insertInboundMessageIdempotent).not.toHaveBeenCalled();
  });
});

describe("status webhook: failed statuses keep Meta's reason (#535)", () => {
  const FAILED_STATUS = {
    id: 'wamid.OUT1',
    status: 'failed',
    timestamp: '1700000100',
    recipient_id: '15551230000',
    errors: [
      {
        code: 131049,
        title:
          'This message was not delivered to maintain healthy ecosystem engagement.',
        message:
          'This message was not delivered to maintain healthy ecosystem engagement.',
        error_data: {
          details:
            'In order to maintain a healthy ecosystem engagement, the message failed to be delivered.',
        },
        href: 'https://developers.facebook.com/docs/whatsapp/cloud-api/support/error-codes/',
      },
    ],
  };

  it('hands code, title and details to updateMessageStatusByWamid with the status', async () => {
    h.getMessageByWamid.mockResolvedValue({
      id: 'm1',
      conversation_id: 'conv-1',
      status: 'sent',
    });
    h.updateMessageStatusByWamid.mockResolvedValue({
      id: 'm1',
      conversation_id: 'conv-1',
      status: 'failed',
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await runStatusWebhook(FAILED_STATUS);
    } finally {
      warn.mockRestore();
    }

    expect(h.updateMessageStatusByWamid).toHaveBeenCalledWith(
      'acc-1',
      'wamid.OUT1',
      'failed',
      {
        code: 131049,
        title: FAILED_STATUS.errors[0].title,
        details: FAILED_STATUS.errors[0].error_data.details,
      },
    );
  });

  it('logs one warning line carrying the wamid, code and title', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await runStatusWebhook(FAILED_STATUS);
      expect(warn).toHaveBeenCalledTimes(1);
      const line = String(warn.mock.calls[0][0]);
      expect(line).toContain('wamid.OUT1');
      expect(line).toContain('131049');
      expect(line).toContain(FAILED_STATUS.errors[0].title);
      expect(line).toContain(FAILED_STATUS.errors[0].error_data.details);
    } finally {
      warn.mockRestore();
    }
  });

  it('folds the reason into broadcast_recipients transition errorMessage', async () => {
    h.findBroadcastRecipientsByWamid.mockResolvedValue([
      { id: 'rec-1', status: 'sent' },
    ]);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await runStatusWebhook(FAILED_STATUS);
    } finally {
      warn.mockRestore();
    }

    expect(h.transitionBroadcastRecipientStatus).toHaveBeenCalledTimes(1);
    const call = h.transitionBroadcastRecipientStatus.mock.calls[0];
    expect(call[0]).toBe('acc-1');
    expect(call[1]).toBe('rec-1');
    expect(call[2]).toBe('failed');
    const reason = String(call[3].errorMessage);
    expect(reason).toContain('131049');
    expect(reason).toContain(FAILED_STATUS.errors[0].title);
    expect(reason).toContain(FAILED_STATUS.errors[0].error_data.details);
  });

  it('buffers a status that arrives before the outbound message commits', async () => {
    h.getMessageByWamid.mockResolvedValue(null);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await runStatusWebhook({ ...FAILED_STATUS, errors: undefined });
    } finally {
      warn.mockRestore();
    }
    expect(warn).not.toHaveBeenCalled();
    expect(h.bufferPendingMessageStatus).toHaveBeenCalledWith(
      'acc-1',
      expect.objectContaining({
        wamid: 'wamid.OUT1',
        status: 'failed',
        errorCode: null,
        errorTitle: null,
        errorDetails: null,
      }),
    );
  });

  it('a plain delivered status passes undefined failure so error columns stay untouched', async () => {
    h.getMessageByWamid.mockResolvedValue({
      id: 'm1',
      conversation_id: 'conv-1',
      status: 'sent',
    });
    h.findBroadcastRecipientsByWamid.mockResolvedValue([
      { id: 'rec-1', status: 'sent' },
    ]);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await runStatusWebhook({
        id: 'wamid.OUT1',
        status: 'delivered',
        timestamp: '1700000100',
        recipient_id: '15551230000',
      });
    } finally {
      warn.mockRestore();
    }

    expect(warn).not.toHaveBeenCalled();
    expect(h.updateMessageStatusByWamid).toHaveBeenCalledWith(
      'acc-1',
      'wamid.OUT1',
      'delivered',
      undefined,
    );
    expect(h.transitionBroadcastRecipientStatus).toHaveBeenCalledWith(
      'acc-1',
      'rec-1',
      'delivered',
      { at: new Date(1700000100 * 1000), errorMessage: undefined },
    );
  });

  it('a late delivered status never regresses a recipient that is already read', async () => {
    h.findBroadcastRecipientsByWamid.mockResolvedValue([
      { id: 'rec-1', status: 'read' },
    ]);
    await runStatusWebhook({
      id: 'wamid.OUT1',
      status: 'delivered',
      timestamp: '1700000100',
      recipient_id: '15551230000',
    });

    expect(h.transitionBroadcastRecipientStatus).not.toHaveBeenCalled();
  });
});

describe('inbound webhook: automation waiting for a reply', () => {
  const triggersFired = () =>
    h.runAutomationsForTrigger.mock.calls.map(
      (call) => (call[0] as { triggerType: string }).triggerType,
    );

  it('offers the message to a waiting automation before any trigger fires', async () => {
    await runWebhook();

    expect(h.resumeAwaitingReply).toHaveBeenCalledWith(
      expect.objectContaining({
        context: expect.objectContaining({ message_text: 'hello' }),
      }),
    );
    expect(triggersFired()).toEqual(
      expect.arrayContaining(['new_message_received', 'keyword_match']),
    );
  });

  it('suppresses content triggers and AI reply when a waiting automation took it', async () => {
    h.resumeAwaitingReply.mockResolvedValue(true);

    await runWebhook();

    expect(triggersFired()).not.toContain('new_message_received');
    expect(triggersFired()).not.toContain('keyword_match');
    expect(h.dispatchInboundToAiReply).not.toHaveBeenCalled();
  });

  it('leaves the message to a flow that consumed it', async () => {
    h.dispatchInboundToFlows.mockResolvedValue({ consumed: true });

    await runWebhook();

    expect(h.resumeAwaitingReply).not.toHaveBeenCalled();
  });
});

describe('inbound webhook: oversized body cap', () => {
  it('answers 413 for a body over the cap and schedules no processing', async () => {
    const before = h.state.afterCallbacks.length;
    const res = (await POST(
      signedPost('x'.repeat(MAX_WEBHOOK_BODY_BYTES + 1)),
    )) as unknown as { init?: { status?: number } };
    expect(res.init?.status).toBe(413);
    expect(h.state.afterCallbacks).toHaveLength(before);
  });

  it('answers 413 from the declared Content-Length alone', async () => {
    const before = h.state.afterCallbacks.length;
    const req = new Request('http://localhost/api/whatsapp/webhook', {
      method: 'POST',
      headers: {
        'content-length': String(MAX_WEBHOOK_BODY_BYTES + 1),
        'x-hub-signature-256': 'sha256=stub',
      },
      body: '{}',
    });
    const res = (await POST(req)) as unknown as { init?: { status?: number } };
    expect(res.init?.status).toBe(413);
    expect(h.state.afterCallbacks).toHaveLength(before);
  });

  it('lets a body at the cap through to JSON parsing', async () => {
    const res = (await POST(
      signedPost('x'.repeat(MAX_WEBHOOK_BODY_BYTES)),
    )) as unknown as { init?: { status?: number } };
    expect(res.init?.status).toBe(400);
  });
});

describe('status webhook: scoped to the receiving number', () => {
  const DELIVERED = {
    id: 'wamid.OUT1',
    status: 'delivered',
    timestamp: '1700000100',
    recipient_id: '15551230000',
  };

  it('resolves the account from metadata.phone_number_id before touching messages', async () => {
    h.getMessageByWamid.mockResolvedValue({
      id: 'm1',
      conversation_id: 'conv-9',
      status: 'sent',
    });
    await runStatusWebhook(DELIVERED);

    expect(h.findWhatsappConfigsByPhoneNumberId).toHaveBeenCalledWith('pn-1');
    expect(h.updateMessageStatusByWamid).toHaveBeenCalledWith(
      'acc-1',
      'wamid.OUT1',
      'delivered',
      undefined,
    );
  });

  it('dispatches message.status_updated to that account when the row advanced', async () => {
    h.getMessageByWamid.mockResolvedValue({
      id: 'm1',
      conversation_id: 'conv-9',
      status: 'sent',
    });
    h.updateMessageStatusByWamid.mockResolvedValue({
      id: 'm1',
      conversation_id: 'conv-9',
      status: 'delivered',
    });

    await runStatusWebhook(DELIVERED);

    expect(h.dispatchAccountWebhookEvent).toHaveBeenCalledWith(
      'acc-1',
      'message.status_updated',
      {
        whatsapp_message_id: 'wamid.OUT1',
        conversation_id: 'conv-9',
        status: 'delivered',
      },
    );
  });

  it('dispatches nothing when the status was stale and moved no row', async () => {
    h.getMessageByWamid.mockResolvedValue({
      id: 'm1',
      conversation_id: 'conv-9',
      status: 'read',
    });
    h.updateMessageStatusByWamid.mockResolvedValue({
      id: 'm1',
      conversation_id: 'conv-9',
      status: 'read',
    });

    await runStatusWebhook(DELIVERED);
    expect(h.dispatchAccountWebhookEvent).not.toHaveBeenCalled();
  });
});

describe('inbound webhook: first_inbound_message fires once', () => {
  const firstInboundRuns = () =>
    h.runAutomationsForTrigger.mock.calls.filter(
      ([arg]) => arg.triggerType === 'first_inbound_message',
    ).length;

  it('claims the conversation atomically so a concurrent second message does not refire it', async () => {
    await runWebhook();
    await runWebhook({ ...TEXT_MESSAGE, id: 'wamid.TEST2' });

    expect(h.state.firstInboundClaims).toBe(2);
    expect(firstInboundRuns()).toBe(1);
  });

  it('does not claim on a replayed delivery', async () => {
    h.insertInboundMessageIdempotent.mockResolvedValue({
      created: false,
      message: { id: 'msg-1', conversation_id: 'conv-1' },
    });
    await runWebhook();
    expect(h.state.firstInboundClaims).toBe(0);
  });
});
