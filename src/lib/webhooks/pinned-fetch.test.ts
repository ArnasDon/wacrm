import dns from 'node:dns';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { SupabaseClient } from '@supabase/supabase-js';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// The real connection path against a local server: only DNS is simulated.
// `answers` is what each successive resolution of the test host returns.
const names = vi.hoisted(() => ({ answers: [] as string[][], acceptLoopback: false }));
const nextAnswer = vi.hoisted(() => () => {
  const addresses = names.answers.length > 1 ? names.answers.shift()! : names.answers[0];
  return addresses.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));
});

vi.mock('node:dns/promises', async (original) => ({
  ...(await original<typeof import('node:dns/promises')>()),
  lookup: async () => nextAnswer(),
}));
vi.mock('./ssrf', async (original) => {
  const actual = await original<typeof import('./ssrf')>();
  return {
    ...actual,
    isPrivateOrReservedIp: (ip: string) =>
      names.acceptLoopback && ip === '127.0.0.1' ? false : actual.isPrivateOrReservedIp(ip),
  };
});
vi.mock('@/lib/whatsapp/meta-api', () => ({
  uploadResumableMedia: vi.fn(async () => ({ handle: 'HANDLE123' })),
}));

import { encrypt } from '@/lib/whatsapp/encryption';
import { ensureImageHeaderHandle } from '@/lib/whatsapp/template-header-handle';
import type { TemplatePayload } from '@/lib/whatsapp/template-validators';
import { dispatchWebhookEvent } from './deliver';
import { isBlockedDestination, pinnedFetch } from './pinned-fetch';

const PUBLIC = '93.184.216.34';
let server: Server;
let port = 0;
let connections = 0;

beforeAll(async () => {
  server = createServer((req, res) => {
    res.setHeader('connection', 'close'); // each test opens its own
    if (req.url === '/moved') res.writeHead(302, { location: '/elsewhere' }).end();
    else res.end(`host=${req.headers.host}`);
  });
  server.on('connection', () => connections++);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as AddressInfo).port;
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
});
beforeEach(() => {
  connections = 0;
  names.answers = [[PUBLIC]];
  names.acceptLoopback = false;
  // On the module object itself, so Node's own connections see it too.
  vi.spyOn(dns, 'lookup').mockImplementation(((
    _host: string,
    _options: unknown,
    done: (err: null, found: unknown) => void,
  ) => process.nextTick(() => done(null, nextAnswer()))) as unknown as typeof dns.lookup);
});
afterEach(() => vi.restoreAllMocks());

describe('pinnedFetch', () => {
  it('connects to the address it validated and keeps the original host', async () => {
    names.acceptLoopback = true;
    names.answers = [['127.0.0.1']];
    const res = await pinnedFetch(`http://hook.test:${port}/`);
    expect(await res.text()).toBe(`host=hook.test:${port}`);
    expect(connections).toBe(1);
  });

  it('never follows a redirect on its own', async () => {
    names.acceptLoopback = true;
    names.answers = [['127.0.0.1']];
    expect((await pinnedFetch(`http://hook.test:${port}/moved`)).status).toBe(302);
  });

  it.each([
    ['the address', ['127.0.0.1']],
    ['any of its addresses', [PUBLIC, '127.0.0.1']],
    ['no address', []],
  ])('opens no connection when %s is not public', async (_label, answer) => {
    names.answers = [answer];
    const err = await pinnedFetch(`http://hook.test:${port}/`).catch((e: unknown) => e);
    expect(isBlockedDestination(err)).toBe(true);
    expect(connections).toBe(0);
  });

  it('applies the same rule to a literal address', async () => {
    const err = await pinnedFetch(`http://127.0.0.1:${port}/`).catch((e: unknown) => e);
    expect(isBlockedDestination(err)).toBe(true);
    expect(connections).toBe(0);
  });

  it('goes through globalThis.fetch, where tests and E2E put their doubles', async () => {
    const double = vi.fn(async () => new Response('double'));
    vi.stubGlobal('fetch', double);
    try {
      expect(await (await pinnedFetch('https://hook.test/')).text()).toBe('double');
      expect(double).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('destinations validate the address they actually connect to', () => {
  it('webhook delivery', async () => {
    names.answers = [[PUBLIC], ['127.0.0.1']];
    const rpcs: string[] = [];
    const query: Record<string, unknown> = {
      select: () => query,
      eq: () => query,
      contains: async () => ({
        data: [{ id: 'ep', url: `http://hook.test:${port}/`, secret: encrypt('s') }],
        error: null,
      }),
      update: () => query,
    };
    const db = {
      from: () => query,
      rpc: async (name: string) => {
        rpcs.push(name);
        return { error: null };
      },
    } as unknown as SupabaseClient;
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    await dispatchWebhookEvent(db, 'acct', 'message.received', {});

    expect(connections).toBe(0);
    expect(rpcs).toEqual(['record_webhook_failure']);
  });

  it('template header image', async () => {
    vi.stubEnv('META_APP_ID', 'app');
    names.answers = [[PUBLIC], ['127.0.0.1']];
    const payload = {
      header_type: 'image',
      header_media_url: `https://hook.test:${port}/img.png`,
    } as TemplatePayload;

    await expect(ensureImageHeaderHandle(payload, 'tok')).rejects.toThrow(/publicly reachable/);

    expect(connections).toBe(0);
    expect(payload.header_handle).toBeUndefined();
    vi.unstubAllEnvs();
  });
});
