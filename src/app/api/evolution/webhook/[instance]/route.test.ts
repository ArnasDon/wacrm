import crypto from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const metaPost = vi.fn<(req: Request) => Promise<Response>>();
vi.mock('@/app/api/whatsapp/webhook/route', () => ({
  POST: (req: Request) => metaPost(req),
}));
vi.mock('@/lib/whatsapp/encryption', () => ({
  decrypt: (v: string) => v.replace(/^enc:/, ''),
}));

let configRow: Record<string, unknown> | null = null;
const filters: Array<[string, unknown]> = [];
const updates: Array<Record<string, unknown>> = [];
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from: () => {
      const q = {
        select: () => q,
        eq: (col: string, val: unknown) => {
          filters.push([col, val]);
          return q;
        },
        maybeSingle: async () => ({ data: configRow, error: null }),
        update: (patch: Record<string, unknown>) => {
          updates.push(patch);
          return q;
        },
        then: (resolve: (v: { error: null }) => void) =>
          resolve({ error: null }),
      };
      return q;
    },
  }),
}));

const { POST } = await import('./route');

const INSTANCE = 'wacrm-abc';
const SECRET = 'hook-secret';

function call(
  body: unknown,
  opts: { secret?: string | null; instance?: string } = {}
) {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
  };
  const secret = opts.secret === undefined ? SECRET : opts.secret;
  if (secret) headers['x-wacrm-webhook-secret'] = secret;
  return POST(
    new Request('https://crm.example.com/api/evolution/webhook/x', {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ instance: opts.instance ?? INSTANCE }) }
  );
}

const TEXT_EVENT = {
  event: 'messages.upsert',
  instance: INSTANCE,
  apikey: 'should-never-matter',
  data: {
    key: { remoteJid: '5511999990000@s.whatsapp.net', fromMe: false, id: 'M1' },
    pushName: 'Maria',
    message: { conversation: 'Oi' },
    messageTimestamp: 1764540000,
  },
};

beforeEach(() => {
  configRow = {
    account_id: 'acct-1',
    evolution_webhook_secret: `enc:${SECRET}`,
  };
  filters.length = 0;
  updates.length = 0;
  metaPost.mockReset();
  metaPost.mockResolvedValue(new Response('{}', { status: 200 }));
  process.env.META_APP_SECRET = 'app-secret';
});

describe('POST /api/evolution/webhook/[instance]', () => {
  it('forwards a converted, correctly signed body to the Meta handler', async () => {
    const res = await call(TEXT_EVENT);
    expect(res.status).toBe(200);
    expect(filters).toEqual([
      ['provider', 'evolution'],
      ['evolution_instance', INSTANCE],
    ]);
    expect(metaPost).toHaveBeenCalledTimes(1);
    const forwarded = metaPost.mock.calls[0][0];
    const raw = await forwarded.text();
    const expected =
      'sha256=' +
      crypto.createHmac('sha256', 'app-secret').update(raw).digest('hex');
    expect(forwarded.headers.get('x-hub-signature-256')).toBe(expected);
    const body = JSON.parse(raw);
    expect(body.entry[0].changes[0].value.metadata.phone_number_id).toBe(
      'evo:wacrm-abc'
    );
    expect(body.entry[0].changes[0].value.messages[0]).toMatchObject({
      id: 'M1',
      from: '5511999990000',
      text: { body: 'Oi' },
    });
  });

  it('rejects a wrong or missing secret, an unknown instance and a bad name alike', async () => {
    expect((await call(TEXT_EVENT, { secret: 'nope' })).status).toBe(401);
    expect((await call(TEXT_EVENT, { secret: null })).status).toBe(401);
    expect((await call(TEXT_EVENT, { instance: '../x' })).status).toBe(401);
    configRow = null;
    expect((await call(TEXT_EVENT)).status).toBe(401);
    expect(metaPost).not.toHaveBeenCalled();
  });

  it('rejects a payload naming another instance', async () => {
    expect(
      (await call({ ...TEXT_EVENT, instance: 'wacrm-other' })).status
    ).toBe(401);
  });

  it('acknowledges events it does not process', async () => {
    const res = await call({
      event: 'chats.upsert',
      instance: INSTANCE,
      data: [],
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ignored' });
    expect(metaPost).not.toHaveBeenCalled();
  });

  it('forwards messages sent from the phone as coexistence echoes', async () => {
    const own = await call({
      ...TEXT_EVENT,
      data: {
        ...TEXT_EVENT.data,
        key: { ...TEXT_EVENT.data.key, fromMe: true },
      },
    });
    expect(await own.json()).toEqual({ status: 'received' });
    expect(metaPost).toHaveBeenCalledTimes(1);
  });

  it('forwards delivery receipts', async () => {
    await call({
      event: 'MESSAGES_UPDATE',
      instance: INSTANCE,
      data: {
        keyId: 'OUT1',
        remoteJid: '5511999990000@s.whatsapp.net',
        fromMe: true,
        status: 'READ',
      },
    });
    const body = JSON.parse(await metaPost.mock.calls[0][0].text());
    expect(body.entry[0].changes[0].value.statuses[0]).toMatchObject({
      id: 'OUT1',
      status: 'read',
    });
  });

  it('keeps the connection status in step with connection.update', async () => {
    const res = await call({
      event: 'connection.update',
      instance: INSTANCE,
      data: {
        instance: INSTANCE,
        state: 'open',
        wuid: '5511999990000@s.whatsapp.net',
      },
    });
    expect(res.status).toBe(200);
    expect(updates[0]).toMatchObject({ status: 'connected' });
    expect(filters).toContainEqual(['evolution_instance', INSTANCE]);
    expect(metaPost).not.toHaveBeenCalled();
  });

  it('refuses to process without META_APP_SECRET', async () => {
    delete process.env.META_APP_SECRET;
    expect((await call(TEXT_EVENT)).status).toBe(503);
    expect(metaPost).not.toHaveBeenCalled();
  });

  it('reports a handler failure so Evolution retries', async () => {
    metaPost.mockResolvedValue(new Response('{}', { status: 401 }));
    expect((await call(TEXT_EVENT)).status).toBe(500);
  });
});
