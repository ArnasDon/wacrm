import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let callerRole = 'admin';
let signedIn = true;
let claimedByOtherAccount = false;

const configInserts: Record<string, unknown>[] = [];
const configUpdates: Record<string, unknown>[] = [];

function makeSupabaseMock() {
  function builder(table: string) {
    const result = () => {
      switch (table) {
        case 'profiles':
          return {
            data: { account_id: 'acct-1', account_role: callerRole },
            error: null,
          };
        case 'accounts':
          return { data: { id: 'acct-1', name: 'Acme' }, error: null };
        default:
          return { data: null, error: null };
      }
    };
    const b: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'neq']) b[m] = vi.fn(() => b);
    b.insert = vi.fn((row: Record<string, unknown>) => {
      if (table === 'whatsapp_config') configInserts.push(row);
      return b;
    });
    b.update = vi.fn((patch: Record<string, unknown>) => {
      if (table === 'whatsapp_config') configUpdates.push(patch);
      return b;
    });
    b.single = vi.fn(async () => result());
    b.maybeSingle = vi.fn(async () => result());
    b.then = (resolve: (v: unknown) => unknown) =>
      resolve({ data: null, error: null });
    return b;
  }
  return {
    auth: {
      getUser: vi.fn(async () =>
        signedIn
          ? { data: { user: { id: 'user-1' } }, error: null }
          : { data: { user: null }, error: { message: 'no session' } }
      ),
    },
    from: vi.fn((table: string) => builder(table)),
  };
}

let supabaseMock = makeSupabaseMock();

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => supabaseMock),
}));

vi.mock('@supabase/supabase-js', () => ({
  createClient: vi.fn(() => ({
    from: vi.fn(() => {
      const b: Record<string, unknown> = {};
      for (const m of ['select', 'eq', 'neq']) b[m] = vi.fn(() => b);
      b.maybeSingle = vi.fn(async () => ({
        data: claimedByOtherAccount ? { account_id: 'acct-other' } : null,
        error: null,
      }));
      return b;
    }),
  })),
}));

vi.mock('@/lib/whatsapp/encryption', () => ({
  decrypt: vi.fn(() => 'plaintext'),
  encrypt: vi.fn((v: string) => `enc(${v})`),
}));

const meta = vi.hoisted(() => {
  class MetaApiError extends Error {
    code: number | null;
    subcode: number | null;
    type: string | null;
    fbtraceId: string | null;
    httpStatus: number;
    details: string | null;
    constructor(
      message: string,
      f: { code?: number; type?: string; httpStatus: number }
    ) {
      super(message);
      this.code = f.code ?? null;
      this.subcode = null;
      this.type = f.type ?? null;
      this.fbtraceId = 'trace-1';
      this.httpStatus = f.httpStatus;
      this.details = null;
    }
  }
  return {
    MetaApiError,
    exchangeEmbeddedSignupCode: vi.fn(async () => 'business-token'),
    inspectBusinessToken: vi.fn(
      async (): Promise<{
        appId: string | null;
        isValid: boolean;
        expiresAt: number | null;
        granularScopes: { scope: string; target_ids?: string[] }[];
      }> => ({
        appId: 'app-1',
        isValid: true,
        expiresAt: 0,
        granularScopes: [
          { scope: 'whatsapp_business_management', target_ids: ['444555666'] },
          { scope: 'whatsapp_business_messaging', target_ids: ['444555666'] },
        ],
      })
    ),
    verifyPhoneNumber: vi.fn(async () => ({
      id: '111222333',
      display_phone_number: '+91 90000 00000',
      verified_name: 'Acme',
    })),
    listWabaPhoneNumbers: vi.fn(async () => [{ id: '111222333' }]),
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    registerPhoneNumber: vi.fn(async (_args: { pin: string }) => ({
      success: true,
      alreadyRegistered: false,
    })),
    subscribeWabaToApp: vi.fn(async () => undefined),
  };
});
vi.mock('@/lib/whatsapp/meta-api', () => meta);

import { POST } from './route';
import { __resetRateLimitForTests } from '@/lib/rate-limit';

function finish(overrides: Record<string, unknown> = {}) {
  return POST(
    new Request('http://localhost/api/whatsapp/embedded-signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        code: 'AQB-one-time-code',
        waba_id: '444555666',
        phone_number_id: '111222333',
        business_id: '777888999',
        event: 'FINISH',
        ...overrides,
      }),
    })
  );
}

const ENV_KEYS = ['META_APP_ID', 'META_APP_SECRET'] as const;
const savedEnv: Record<string, string | undefined> = {};

beforeEach(() => {
  __resetRateLimitForTests();
  for (const k of ENV_KEYS) savedEnv[k] = process.env[k];
  process.env.META_APP_ID = 'app-1';
  process.env.META_APP_SECRET = 'secret-1,secret-2';
  callerRole = 'admin';
  signedIn = true;
  claimedByOtherAccount = false;
  configInserts.length = 0;
  configUpdates.length = 0;
  supabaseMock = makeSupabaseMock();
  for (const fn of Object.values(meta))
    if (typeof fn === 'function' && 'mockClear' in fn) fn.mockClear();
});

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
});

describe('POST /api/whatsapp/embedded-signup', () => {
  it('exchanges the code, registers with a generated PIN and saves an embedded connection', async () => {
    const res = await finish();
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toMatchObject({
      success: true,
      saved: true,
      registered: true,
    });
    expect(meta.exchangeEmbeddedSignupCode).toHaveBeenCalledWith({
      code: 'AQB-one-time-code',
      appId: 'app-1',
      appSecret: 'secret-1',
    });
    expect(meta.verifyPhoneNumber).toHaveBeenCalledWith({
      phoneNumberId: '111222333',
      accessToken: 'business-token',
    });
    expect(meta.subscribeWabaToApp).toHaveBeenCalledWith({
      wabaId: '444555666',
      accessToken: 'business-token',
    });
    const registerArgs = meta.registerPhoneNumber.mock.calls[0][0];
    expect(registerArgs.pin).toMatch(/^\d{6}$/);

    expect(configInserts).toHaveLength(1);
    expect(configInserts[0]).toMatchObject({
      account_id: 'acct-1',
      user_id: 'user-1',
      phone_number_id: '111222333',
      waba_id: '444555666',
      access_token: 'enc(business-token)',
      connection_method: 'embedded',
      business_id: '777888999',
      token_expires_at: null,
      two_step_pin: `enc(${registerArgs.pin})`,
      status: 'connected',
    });
  });

  it.each(['viewer', 'agent'])(
    'refuses the %s role before any Meta call',
    async (role) => {
      callerRole = role;
      const res = await finish();
      expect(res.status).toBe(403);
      expect(meta.exchangeEmbeddedSignupCode).not.toHaveBeenCalled();
      expect(configInserts).toHaveLength(0);
    }
  );

  it('answers 401 without a session', async () => {
    signedIn = false;
    const res = await finish();
    expect(res.status).toBe(401);
    expect(meta.exchangeEmbeddedSignupCode).not.toHaveBeenCalled();
  });

  it('answers 503 when the server has no Meta app credentials', async () => {
    delete process.env.META_APP_ID;
    const res = await finish();
    expect(res.status).toBe(503);
    expect(meta.exchangeEmbeddedSignupCode).not.toHaveBeenCalled();
  });

  it.each([
    [{ code: '' }, 'code'],
    [{ waba_id: '+91 9000' }, 'waba_id'],
    [{ phone_number_id: 'abc' }, 'phone_number_id'],
    [{ event: 'CANCEL' }, 'event'],
  ])('rejects a bad body %j', async (override, field) => {
    const res = await finish(override);
    const body = await res.json();
    expect(res.status).toBe(400);
    expect(body.field).toBe(field);
    expect(meta.exchangeEmbeddedSignupCode).not.toHaveBeenCalled();
  });

  it('explains an expired or reused code', async () => {
    meta.exchangeEmbeddedSignupCode.mockRejectedValueOnce(
      new meta.MetaApiError('This authorization code has expired.', {
        code: 100,
        type: 'OAuthException',
        httpStatus: 400,
      })
    );
    const res = await finish();
    const body = await res.json();
    expect(res.status).toBe(400);
    expect(body.error).toMatch(/expire after 5 minutes/);
    expect(body.meta).toMatchObject({
      step: 'exchange_code',
      fbtrace_id: 'trace-1',
    });
    expect(configInserts).toHaveLength(0);
  });

  it('refuses a WABA the business token was not granted', async () => {
    const res = await finish({ waba_id: '123123123' });
    const body = await res.json();
    expect(res.status).toBe(403);
    expect(body.field).toBe('waba_id');
    expect(meta.verifyPhoneNumber).not.toHaveBeenCalled();
    expect(meta.registerPhoneNumber).not.toHaveBeenCalled();
    expect(configInserts).toHaveLength(0);
  });

  it('refuses a token issued to another app', async () => {
    meta.inspectBusinessToken.mockResolvedValueOnce({
      appId: 'someone-else',
      isValid: true,
      expiresAt: 0,
      granularScopes: [
        { scope: 'whatsapp_business_management', target_ids: ['444555666'] },
      ],
    });
    const res = await finish();
    expect(res.status).toBe(400);
    expect(configInserts).toHaveLength(0);
  });

  it('refuses a number another account already connected', async () => {
    claimedByOtherAccount = true;
    const res = await finish();
    expect(res.status).toBe(409);
    expect(meta.registerPhoneNumber).not.toHaveBeenCalled();
    expect(configInserts).toHaveLength(0);
  });

  it('does not register a WhatsApp Business app (coexistence) number', async () => {
    const res = await finish({
      event: 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING',
    });
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body).toMatchObject({ success: true, registered: true });
    expect(meta.registerPhoneNumber).not.toHaveBeenCalled();
    expect(meta.subscribeWabaToApp).toHaveBeenCalledTimes(1);
    expect(configInserts[0]).toMatchObject({
      connection_method: 'embedded',
      two_step_pin: null,
    });
  });

  it('records an expiring token', async () => {
    meta.inspectBusinessToken.mockResolvedValueOnce({
      appId: 'app-1',
      isValid: true,
      expiresAt: 1_800_000_000,
      granularScopes: [{ scope: 'whatsapp_business_management' }],
    });
    const res = await finish();
    expect(res.status).toBe(200);
    expect(configInserts[0]).toMatchObject({
      token_expires_at: new Date(1_800_000_000 * 1000).toISOString(),
    });
  });
});
