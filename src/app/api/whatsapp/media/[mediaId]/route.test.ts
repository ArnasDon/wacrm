import { createServer, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { requireRole } from '@/lib/auth/account';
import { GET, HEAD } from './route';

vi.mock('@/lib/auth/account', () => ({
  requireRole: vi.fn(),
  toErrorResponse: (error: { status: number }) => new Response(null, { status: error.status }),
}));
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => ({ from }) }));
vi.mock('@/lib/whatsapp/encryption', () => ({ decrypt: () => 'meta-token' }));

const messageLookup = {
  select: vi.fn().mockReturnThis(),
  eq: vi.fn().mockReturnThis(),
  like: vi.fn().mockReturnThis(),
  limit: vi.fn().mockReturnThis(),
  maybeSingle: vi.fn(),
};
const configLookup = {
  select: vi.fn().mockReturnThis(),
  eq: vi.fn().mockReturnThis(),
  single: vi.fn(),
};
const from = vi.fn((table: string) => table === 'messages' ? messageLookup : configLookup);
const mediaId = 'opaque_123';
const mediaPath = `/api/whatsapp/media/${mediaId}`;
const params = { params: Promise.resolve({ mediaId }) };

const get = () => GET(new Request(`http://localhost${mediaPath}`), params);
const head = () => HEAD(new Request(`http://localhost${mediaPath}`, { method: 'HEAD' }), params);

// Meta answers the lookup with a double; the file comes over a real
// connection from this server, so reading it behaves as in production.
const realFetch = globalThis.fetch;
const lookup = vi.fn();
const download = vi.fn();
let cdn: Server;
let serveFile: (res: ServerResponse) => void;
let mimeType: string;

beforeAll(async () => {
  cdn = createServer((_req, res) => serveFile(res));
  await new Promise<void>((resolve) => cdn.listen(0, '127.0.0.1', resolve));
});
afterAll(() => {
  cdn.closeAllConnections();
  cdn.close();
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  mimeType = 'application/pdf';
  serveFile = (res) => {
    res.writeHead(200, { 'content-type': 'application/octet-stream' }).end('%PDF-1.7 fixture');
  };
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
    if (new URL(url).hostname === 'graph.facebook.com') {
      lookup(url);
      const file = `http://127.0.0.1:${(cdn.address() as AddressInfo).port}/file`;
      return Promise.resolve(Response.json({ url: file, mime_type: mimeType }));
    }
    download(url);
    return realFetch(url, init);
  });
  vi.mocked(requireRole).mockResolvedValue({
    accountId: 'allowed-account',
    supabase: { from, rpc: async () => ({ data: true, error: null }) },
  } as unknown as Awaited<ReturnType<typeof requireRole>>);
  messageLookup.maybeSingle.mockResolvedValue({ data: { id: 'inbox-message' }, error: null });
  configLookup.single.mockResolvedValue({ data: { access_token: 'encrypted' }, error: null });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('authenticated WhatsApp media proxy', () => {
  it('returns document MIME from HEAD without downloading the file', async () => {
    const response = await head();

    expect(messageLookup.eq).toHaveBeenCalledWith('media_url', mediaPath);
    expect(messageLookup.eq).toHaveBeenCalledWith('conversations.account_id', 'allowed-account');
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('application/pdf');
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(await response.text()).toBe('');
    expect(download).not.toHaveBeenCalled();
  });

  it('uses the stored Meta MIME when the CDN sends generic bytes', async () => {
    const response = await get();

    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('application/pdf');
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(await response.text()).toBe('%PDF-1.7 fixture');
  });

  it('does not resolve media without a matching message in the active account', async () => {
    messageLookup.maybeSingle.mockResolvedValue({ data: null, error: null });

    const response = await get();

    expect(response.status).toBe(404);
    expect(from).not.toHaveBeenCalledWith('whatsapp_config');
    expect(lookup).not.toHaveBeenCalled();
  });

  it('does not resolve media for anonymous requests', async () => {
    vi.mocked(requireRole).mockRejectedValue({ status: 401 });

    const response = await head();

    expect(response.status).toBe(401);
    expect(from).not.toHaveBeenCalled();
    expect(lookup).not.toHaveBeenCalled();
  });
});

describe('what the browser may render from an attachment (SEC-002)', () => {
  const serveAs = (type: string) => {
    mimeType = type;
    serveFile = (res) => res.writeHead(200, { 'content-type': type }).end('file');
  };

  it.each(['image/jpeg', 'image/png', 'image/webp', 'audio/ogg; codecs=opus', 'audio/mpeg', 'video/mp4'])(
    'shows %s in place',
    async (type) => {
      serveAs(type);
      const response = await get();
      expect(response.headers.get('Content-Disposition')).toMatch(/^inline; filename="opaque_123\./);
      expect(response.headers.get('Content-Type')).toBe(type.split(';')[0]);
    },
  );

  it.each([
    'text/html; charset=utf-8',
    'application/xhtml+xml',
    'image/svg+xml',
    'text/xml',
    'application/pdf',
    'application/octet-stream',
    'sin-formato',
  ])('downloads %s', async (type) => {
    serveAs(type);
    const response = await get();
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Disposition')).toMatch(/^attachment; filename="opaque_123\./);
  });

  it.each(['image/png', 'text/html'])('isolates the answer itself (%s)', async (type) => {
    serveAs(type);
    for (const response of [await get(), await head()]) {
      expect(response.headers.get('Content-Security-Policy')).toBe("default-src 'none'; sandbox");
      expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
    }
  });
});

describe('transfer of large or slow files (BE-005)', () => {
  const MB = 1024 * 1024;

  /** Serves `total` bytes and reports how many the proxy has taken so far. */
  function serveBytes(total: number, headers: Record<string, string> = {}) {
    const progress = { sent: 0, closed: false };
    serveFile = (res) => {
      res.writeHead(200, { 'content-type': 'video/mp4', ...headers });
      res.on('close', () => (progress.closed = true));
      const next = () => {
        while (progress.sent < total && !res.destroyed) {
          progress.sent += MB;
          if (!res.write(Buffer.alloc(MB))) return void res.once('drain', next);
        }
        res.end();
      };
      next();
    };
    return progress;
  }

  it('takes from Meta only what the reader asks for', async () => {
    const progress = serveBytes(90 * MB, { 'content-length': String(90 * MB) });
    const response = await get();
    const reader = response.body!.getReader();
    await reader.read();
    await new Promise((resolve) => setTimeout(resolve, 100));

    expect(response.headers.get('Content-Length')).toBe(String(90 * MB));
    expect(progress.sent).toBeLessThan(20 * MB);

    // And closing the attachment stops the transfer.
    await reader.cancel();
    await vi.waitFor(() => expect(progress.closed).toBe(true));
    expect(progress.sent).toBeLessThan(20 * MB);
  });

  it('refuses a file declared over the limit', async () => {
    serveBytes(MB, { 'content-length': String(101 * MB) });
    expect((await get()).status).toBe(413);
  });

  it('cuts a file that goes over the limit without declaring it', async () => {
    serveBytes(140 * MB);
    const response = await get();
    expect(response.status).toBe(200);
    await expect(response.arrayBuffer()).rejects.toThrow(/100 MB/);
  });

  it('answers on time when the file server says nothing', async () => {
    let reached = () => {};
    const waiting = new Promise<void>((resolve) => (reached = resolve));
    serveFile = () => reached();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const pending = get();
    await waiting;
    await vi.advanceTimersByTimeAsync(30_000);
    expect((await pending).status).toBe(504);
  });

  it('ends a transfer that stops halfway', async () => {
    let partSent = () => {};
    const halfway = new Promise<void>((resolve) => (partSent = resolve));
    serveFile = (res) => {
      res.writeHead(200, { 'content-type': 'video/mp4' });
      res.write('part', () => partSent());
    };
    const reader = (await get()).body!.getReader();
    expect(new TextDecoder().decode((await reader.read()).value)).toBe('part');
    await halfway;
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const pending = expect(reader.read()).rejects.toThrow(/did not answer/);
    await vi.advanceTimersByTimeAsync(30_000);
    await pending;
  });
});
