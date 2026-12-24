import crypto from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;

const h = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  afterCallbacks: [] as (() => Promise<void> | void)[],
}));

vi.mock('next/server', () => ({
  after: (cb: () => Promise<void> | void) => {
    h.afterCallbacks.push(cb);
  },
  NextResponse: {
    json: (body: unknown, init?: { status?: number }) => ({ body, ...init }),
  },
}));

vi.mock('@/lib/db/repositories/whatsapp.repo', () => ({
  findWhatsappConfigsByPhoneNumberId: vi.fn(async (phoneNumberId: string) =>
    (h.tables.whatsapp_config ?? []).filter(
      (r) => r.phone_number_id === phoneNumberId,
    ),
  ),
  findWhatsappConfigsByWabaId: vi.fn(async (wabaId: string) =>
    (h.tables.whatsapp_config ?? []).filter((r) => r.waba_id === wabaId),
  ),
  listAllWhatsappConfigsForVerify: vi.fn(async () => h.tables.whatsapp_config ?? []),
  upgradeWhatsappVerifyToken: vi.fn(async () => {}),
  saveWhatsappAppSecretBinding: vi.fn(
    async (accountId: string, configId: string, binding: string) => {
      const row = (h.tables.whatsapp_config ?? []).find(
        (r) => r.account_id === accountId && r.id === configId,
      );
      if (row) row.app_secret_binding = binding;
    },
  ),
  markWhatsappConfigRegisteredFromInbound: vi.fn(
    async (accountId: string, configId: string, receivedAt: Date = new Date()) => {
      const row = (h.tables.whatsapp_config ?? []).find(
        (r) => r.account_id === accountId && r.id === configId,
      );
      if (row && !row.registered_at) {
        row.registered_at = receivedAt.toISOString();
        row.status = 'connected';
        row.last_registration_error = null;
        return true;
      }
      return false;
    },
  ),
  findMessageTemplateByAccountAndMetaId: vi.fn(
    async (accountId: string, metaTemplateId: string) =>
      (h.tables.message_templates ?? []).find(
        (r) =>
          r.account_id === accountId && r.meta_template_id === metaTemplateId,
      ) ?? null,
  ),
  updateMessageTemplate: vi.fn(
    async (accountId: string, id: string, patch: Record<string, unknown>) => {
      const row = (h.tables.message_templates ?? []).find(
        (r) => r.account_id === accountId && r.id === id,
      );
      if (!row) return null;
      if (patch.status !== undefined) row.status = patch.status;
      if (patch.qualityScore !== undefined) row.quality_score = patch.qualityScore;
      if (patch.rejectionReason !== undefined)
        row.rejection_reason = patch.rejectionReason;
      return row;
    },
  ),
  createMessageTemplate: vi.fn(
    async (accountId: string, userId: string, input: Record<string, unknown>) => {
      const row = { id: 'tmpl-new', account_id: accountId, user_id: userId, ...input };
      (h.tables.message_templates ??= []).push(row);
      return row;
    },
  ),
}));

vi.mock('@/lib/db/repositories/broadcast.repo', () => ({
  findBroadcastRecipientsByWamid: vi.fn(async (accountId: string, wamid: string) =>
    (h.tables.broadcast_recipients ?? []).filter(
      (r) => r.account_id === accountId && r.whatsapp_message_id === wamid,
    ),
  ),
  findLatestBroadcastRecipientForContact: vi.fn(async () => null),
  transitionBroadcastRecipientStatus: vi.fn(
    async (accountId: string, recipientId: string, status: string) => {
      const row = (h.tables.broadcast_recipients ?? []).find(
        (r) => r.account_id === accountId && r.id === recipientId,
      );
      if (row) row.status = status;
      return row ?? null;
    },
  ),
}));

vi.mock('@/lib/db/repositories/contact.repo', () => ({
  findContactByPhone: vi.fn(async () => null),
  findContactByWaUserId: vi.fn(async () => null),
  createContact: vi.fn(async (accountId: string, _userId: string, input: Row) => ({
    id: 'contact-1',
    account_id: accountId,
    ...input,
  })),
  updateContact: vi.fn(async (_a: string, id: string, patch: Row) => ({ id, ...patch })),
  captureReferralSourceAtomic: vi.fn(async () => true),
}));

vi.mock('@/lib/db/repositories/inbox.repo', () => ({
  findOrCreateConversation: vi.fn(async (accountId: string) => ({
    created: false,
    conversation: { id: 'conv-1', account_id: accountId },
  })),
  getMessageByWamid: vi.fn(async () => null),
  insertInboundMessageIdempotent: vi.fn(async () => ({
    created: true,
    message: { id: 'msg-1' },
  })),
  claimFirstInboundAt: vi.fn(async () => false),
  bumpConversationOnInbound: vi.fn(async () => null),
  reopenClosedConversation: vi.fn(async () => false),
  bufferPendingMessageStatus: vi.fn(async () => {}),
  updateMessageStatusByWamid: vi.fn(async () => null),
  upsertMessageReaction: vi.fn(async () => ({})),
  removeMessageReaction: vi.fn(async () => false),
}));

vi.mock('@/lib/realtime/bus', () => ({
  publishRealtimeEvent: vi.fn(),
}));
vi.mock('@/lib/storage/cloudinary-mirror', () => ({
  createCloudinaryMirrorStorage: vi.fn(),
}));
vi.mock('@/lib/automations/engine', () => ({
  runAutomationsForTrigger: vi.fn(async () => {}),
  resumeAwaitingReply: vi.fn(async () => false),
}));
vi.mock('@/lib/flows/engine', () => ({
  dispatchInboundToFlows: vi.fn(async () => ({ consumed: false })),
}));
vi.mock('@/lib/ai/auto-reply', () => ({
  dispatchInboundToAiReply: vi.fn(async () => {}),
}));
vi.mock('@/lib/webhooks/deliver', () => ({
  dispatchAccountWebhookEvent: vi.fn(async () => {}),
}));

import { encrypt } from '@/lib/whatsapp/encryption';
import { forgetRejectedAppSecrets } from '@/lib/whatsapp/app-binding';
import { POST } from './route';

const FIRST_APP_SECRET = 'first-app-secret';
const SECOND_APP_SECRET = 'second-app-secret';

const APP_BY_TOKEN: Record<string, { id: string; secret: string }> = {
  'first-token': { id: '1001', secret: FIRST_APP_SECRET },
  'second-token': { id: '1002', secret: SECOND_APP_SECRET },
};

function metaResponse(status: number, body: Row) {
  return Promise.resolve(new Response(JSON.stringify(body), { status }));
}

const invalidToken = () =>
  metaResponse(401, {
    error: { code: 190, message: 'Invalid OAuth access token signature.' },
  });

function meta(url: string, init: { headers: { Authorization: string } }) {
  const { pathname, searchParams } = new URL(url);
  const caller = init.headers.Authorization.replace('Bearer ', '');
  if (pathname.endsWith('/app')) {
    const app = APP_BY_TOKEN[caller];
    return app ? metaResponse(200, { id: app.id }) : invalidToken();
  }
  const callingApp = Object.values(APP_BY_TOKEN).find(
    (app) => `${app.id}|${app.secret}` === caller,
  );
  if (!callingApp) return invalidToken();
  const inspected = APP_BY_TOKEN[searchParams.get('input_token') ?? ''];
  return metaResponse(200, { data: { app_id: inspected?.id, is_valid: true } });
}

const metaWithUnexpectedAnswer = () =>
  metaResponse(200, { id: '1001', data: { app_id: '9999' } });
const metaUnavailable = () => metaResponse(503, {});

const fetchMock = vi.fn();

function messageEntry(wabaId: string, phoneNumberId: string): Row {
  return {
    id: wabaId,
    changes: [
      {
        field: 'messages',
        value: {
          metadata: { phone_number_id: phoneNumberId },
          contacts: [{ wa_id: '15551230000', profile: { name: 'Ada' } }],
          messages: [
            {
              id: 'wamid.in',
              from: '15551230000',
              timestamp: '1700000100',
              type: 'text',
            },
          ],
        },
      },
    ],
  };
}

async function deliver(secret: string, entry: Row) {
  const body = JSON.stringify({ entry: [entry] });
  const signature = crypto.createHmac('sha256', secret).update(body).digest('hex');
  const response = await POST(
    new Request('http://localhost/api/whatsapp/webhook', {
      method: 'POST',
      headers: { 'x-hub-signature-256': `sha256=${signature}` },
      body,
    }),
  );
  for (const cb of h.afterCallbacks.splice(0)) await cb();
  return response;
}

function statusEntry(wabaId: string, phoneNumberId: string, wamid: string): Row {
  return {
    id: wabaId,
    changes: [
      {
        field: 'messages',
        value: {
          metadata: { phone_number_id: phoneNumberId },
          statuses: [
            {
              id: wamid,
              status: 'failed',
              timestamp: '1700000100',
              recipient_id: '15551230000',
            },
          ],
        },
      },
    ],
  };
}

function templateEntry(wabaId: string, field: string, value: Row): Row {
  return { id: wabaId, changes: [{ field, value }] };
}

const config = (accountId: string) =>
  h.tables.whatsapp_config.find((r) => r.account_id === accountId);
const recipient = (id: string) =>
  h.tables.broadcast_recipients.find((r) => r.id === id);
const template = (id: string) =>
  h.tables.message_templates.find((r) => r.id === id);

describe('webhook deliveries from several Meta apps stay inside their own account', () => {
  beforeEach(() => {
    vi.stubEnv('META_APP_SECRET', `${FIRST_APP_SECRET},${SECOND_APP_SECRET}`);
    for (const level of ['error', 'warn', 'info'] as const) {
      vi.spyOn(console, level).mockImplementation(() => {});
    }
    h.afterCallbacks.length = 0;
    forgetRejectedAppSecrets();
    fetchMock.mockReset().mockImplementation(meta);
    vi.stubGlobal('fetch', fetchMock);
    h.tables = {
      whatsapp_config: [
        {
          id: 'cfg-1',
          account_id: 'acc-1',
          user_id: 'admin-1',
          phone_number_id: 'pn-1',
          waba_id: 'waba-1',
          access_token: encrypt('first-token'),
          registered_at: null,
          app_secret_binding: null,
        },
        {
          id: 'cfg-2',
          account_id: 'acc-2',
          user_id: 'admin-2',
          phone_number_id: 'pn-2',
          waba_id: 'waba-2',
          access_token: encrypt('second-token'),
          registered_at: null,
          app_secret_binding: null,
        },
      ],
      broadcast_recipients: [
        {
          id: 'recipient-1',
          account_id: 'acc-1',
          status: 'sent',
          whatsapp_message_id: 'wamid.first',
        },
        {
          id: 'recipient-2',
          account_id: 'acc-2',
          status: 'sent',
          whatsapp_message_id: 'wamid.second',
        },
      ],
      message_templates: [
        {
          id: 'template-1',
          account_id: 'acc-1',
          meta_template_id: '111',
          status: 'APPROVED',
          quality_score: 'GREEN',
        },
        {
          id: 'template-2',
          account_id: 'acc-2',
          meta_template_id: '222',
          status: 'APPROVED',
          quality_score: 'GREEN',
        },
      ],
    };
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('updates the broadcast recipient of the account that owns the number', async () => {
    await deliver(SECOND_APP_SECRET, statusEntry('waba-2', 'pn-2', 'wamid.second'));
    expect(recipient('recipient-2')?.status).toBe('failed');
  });

  it("leaves another account's broadcast recipient alone", async () => {
    await deliver(SECOND_APP_SECRET, statusEntry('waba-2', 'pn-2', 'wamid.first'));
    expect(recipient('recipient-1')?.status).toBe('sent');
  });

  it('leaves every broadcast recipient alone when the number belongs to no account', async () => {
    await deliver(SECOND_APP_SECRET, statusEntry('waba-2', 'pn-unknown', 'wamid.first'));
    expect(recipient('recipient-1')?.status).toBe('sent');
  });

  it('updates the template of the account that owns the WABA', async () => {
    await deliver(
      SECOND_APP_SECRET,
      templateEntry('waba-2', 'message_template_status_update', {
        event: 'DISABLED',
        message_template_id: '222',
      }),
    );
    expect(template('template-2')?.status).toBe('DISABLED');
  });

  it("leaves another account's template status alone", async () => {
    await deliver(
      SECOND_APP_SECRET,
      templateEntry('waba-2', 'message_template_status_update', {
        event: 'DISABLED',
        message_template_id: '111',
      }),
    );
    expect(template('template-1')?.status).toBe('APPROVED');
  });

  it("leaves another account's template quality alone", async () => {
    await deliver(
      SECOND_APP_SECRET,
      templateEntry('waba-2', 'message_template_quality_update', {
        message_template_id: '111',
        new_quality_score: 'RED',
      }),
    );
    expect(template('template-1')?.quality_score).toBe('GREEN');
  });

  it('leaves every template alone when the WABA belongs to no account', async () => {
    await deliver(
      SECOND_APP_SECRET,
      templateEntry('waba-unknown', 'message_template_status_update', {
        event: 'DISABLED',
        message_template_id: '111',
      }),
    );
    expect(template('template-1')?.status).toBe('APPROVED');
  });

  it('accepts an inbound message signed by the app behind the account token', async () => {
    await deliver(FIRST_APP_SECRET, messageEntry('waba-1', 'pn-1'));
    expect(config('acc-1')?.registered_at).not.toBeNull();
  });

  it("refuses an inbound message that names another app's number", async () => {
    await deliver(SECOND_APP_SECRET, messageEntry('waba-1', 'pn-1'));
    expect(config('acc-1')?.registered_at).toBeNull();
  });

  it("refuses a status that names another app's number", async () => {
    await deliver(SECOND_APP_SECRET, statusEntry('waba-1', 'pn-1', 'wamid.first'));
    expect(recipient('recipient-1')?.status).toBe('sent');
  });

  it("refuses a template event that names another app's WABA", async () => {
    await deliver(
      SECOND_APP_SECRET,
      templateEntry('waba-1', 'message_template_status_update', {
        event: 'DISABLED',
        message_template_id: '111',
      }),
    );
    expect(template('template-1')?.status).toBe('APPROVED');
  });

  it('keeps refusing a foreign app after the account has been bound', async () => {
    await deliver(FIRST_APP_SECRET, messageEntry('waba-1', 'pn-1'));
    await deliver(SECOND_APP_SECRET, statusEntry('waba-1', 'pn-1', 'wamid.first'));
    expect(recipient('recipient-1')?.status).toBe('sent');
  });

  it('refuses when Meta reports that the token belongs to some other app', async () => {
    fetchMock.mockImplementation(metaWithUnexpectedAnswer);
    await deliver(SECOND_APP_SECRET, statusEntry('waba-1', 'pn-1', 'wamid.first'));
    expect(recipient('recipient-1')?.status).toBe('sent');
  });

  it('refuses while Meta is unreachable and recovers on the next delivery', async () => {
    fetchMock.mockImplementation(metaUnavailable);
    await deliver(FIRST_APP_SECRET, statusEntry('waba-1', 'pn-1', 'wamid.first'));
    expect(recipient('recipient-1')?.status).toBe('sent');

    fetchMock.mockImplementation(meta);
    await deliver(FIRST_APP_SECRET, statusEntry('waba-1', 'pn-1', 'wamid.first'));
    expect(recipient('recipient-1')?.status).toBe('failed');
  });

  it('asks Meta once, then remembers the app behind the account', async () => {
    await deliver(FIRST_APP_SECRET, statusEntry('waba-1', 'pn-1', 'wamid.first'));
    const callsForFirstDelivery = fetchMock.mock.calls.length;
    await deliver(FIRST_APP_SECRET, statusEntry('waba-1', 'pn-1', 'wamid.first'));
    expect(callsForFirstDelivery).toBeGreaterThan(0);
    expect(fetchMock).toHaveBeenCalledTimes(callsForFirstDelivery);
  });

  it('checks again once the account saves a different access token', async () => {
    await deliver(FIRST_APP_SECRET, statusEntry('waba-1', 'pn-1', 'wamid.unknown'));
    Object.assign(config('acc-1')!, { access_token: encrypt('second-token') });
    await deliver(FIRST_APP_SECRET, statusEntry('waba-1', 'pn-1', 'wamid.first'));
    expect(recipient('recipient-1')?.status).toBe('sent');
  });

  it('never asks Meta on a deployment with a single app', async () => {
    vi.stubEnv('META_APP_SECRET', `${FIRST_APP_SECRET},${FIRST_APP_SECRET}`);
    await deliver(FIRST_APP_SECRET, statusEntry('waba-1', 'pn-1', 'wamid.first'));
    expect(recipient('recipient-1')?.status).toBe('failed');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('does not ask Meta again for an app it already refused', async () => {
    await deliver(SECOND_APP_SECRET, statusEntry('waba-1', 'pn-1', 'wamid.first'));
    const callsForFirstDelivery = fetchMock.mock.calls.length;
    expect(callsForFirstDelivery).toBeGreaterThan(0);
    await deliver(SECOND_APP_SECRET, statusEntry('waba-1', 'pn-1', 'wamid.first'));
    expect(fetchMock).toHaveBeenCalledTimes(callsForFirstDelivery);
  });
});
