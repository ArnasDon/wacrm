import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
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

const get = (headers?: HeadersInit) => GET(new Request(`http://localhost${mediaPath}`, { headers }), params);
const head = () => HEAD(new Request(`http://localhost${mediaPath}`, { method: 'HEAD' }), params);

// Meta answers the lookup with a double; the file comes over a real
// connection from this server, so reading it behaves as in production.
const realFetch = globalThis.fetch;
const lookup = vi.fn();
const download = vi.fn();
let cdn: Server;
let serveFile: (res: ServerResponse, req: IncomingMessage) => void;
let mimeType: string;
let fileSize: number | undefined;

beforeAll(async () => {
  cdn = createServer((req, res) => serveFile(res, req));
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
  fileSize = undefined;
  serveFile = (res) => {
    res.writeHead(200, { 'content-type': 'application/octet-stream' }).end('%PDF-1.7 fixture');
  };
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
    if (new URL(url).hostname === 'graph.facebook.com') {
      lookup(url);
      const file = `http://127.0.0.1:${(cdn.address() as AddressInfo).port}/file`;
      return Promise.resolve(Response.json({ url: file, mime_type: mimeType, file_size: fileSize }));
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

describe('a part of the file, which Safari asks for to play it (MEDIA-RANGE)', () => {
  const MB = 1024 * 1024;
  const file = Buffer.from(Array.from({ length: 1000 }, (_, i) => i % 251));
  const bytes = async (response: Response) => Buffer.from(await response.arrayBuffer());

  /** The file server sends the whole file whatever it is asked for. */
  const wholeFile = (headers: Record<string, string> = { 'content-length': '1000' }) => {
    serveFile = (res) => {
      res.writeHead(200, { 'content-type': 'video/mp4', ...headers });
      for (let at = 0; at < file.length; at += 90) res.write(file.subarray(at, at + 90));
      res.end();
    };
  };
  /** It attends to the range. */
  const rangedFile = () => {
    serveFile = (res, req) => {
      const [, from, to] = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '')!;
      const [start, end] = [Number(from), Math.min(Number(to || 999), 999)];
      if (start > 999) return void res.writeHead(416, { 'content-range': 'bytes */1000' }).end();
      res.writeHead(206, {
        'content-type': 'video/mp4', 'content-range': `bytes ${start}-${end}/1000`, 'content-length': String(end - start + 1),
      }).end(file.subarray(start, end + 1));
    };
  };

  describe.each([['sends it all', wholeFile], ['sends the part', rangedFile]])('when the file server %s', (_label, serve) => {
    beforeEach(() => serve());

    it.each([
      ['bytes=0-1', 0, 1],
      ['bytes=100-389', 100, 389],
      ['bytes=995-', 995, 999],
      ['bytes=990-4000', 990, 999],
    ])('answers %s', async (range, start, end) => {
      const response = await get({ range });
      expect(response.status).toBe(206);
      expect(response.headers.get('Content-Range')).toBe(`bytes ${start}-${end}/1000`);
      expect(response.headers.get('Content-Length')).toBe(String(end - start + 1));
      expect(await bytes(response)).toEqual(file.subarray(start, end + 1));
    });

    it('says how long the file is when asked for what comes after it', async () => {
      const response = await get({ range: 'bytes=1000-' });
      expect(response.status).toBe(416);
      expect(response.headers.get('Content-Range')).toBe('bytes */1000');
    });
  });

  it('keeps the protections of the whole file', async () => {
    wholeFile();
    const response = await get({ range: 'bytes=0-1' });
    expect(response.headers.get('Content-Type')).toBe('video/mp4');
    expect(response.headers.get('Content-Security-Policy')).toBe("default-src 'none'; sandbox");
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  });

  it('takes the size from Meta when the file server does not say it', async () => {
    fileSize = 1000;
    wholeFile({});
    const response = await get({ range: 'bytes=500-509' });
    expect(response.headers.get('Content-Range')).toBe('bytes 500-509/1000');
    expect(await bytes(response)).toEqual(file.subarray(500, 510));
  });

  it.each([
    ['nobody knows the size', {}, { range: 'bytes=0-1' }],
    ['several parts are asked for', undefined, { range: 'bytes=0-1,5-6' }],
    ['the part depends on a version we do not give', undefined, { range: 'bytes=0-1', 'if-range': '"abc"' }],
  ])('sends the whole file when %s', async (_label, served, headers) => {
    wholeFile(served);
    let passedOn: string | undefined;
    const serve = serveFile;
    serveFile = (res, req) => {
      passedOn = req.headers.range;
      serve(res, req);
    };
    const response = await get(headers as HeadersInit);
    expect(passedOn).toBe(served ? headers.range : undefined);
    expect(response.status).toBe(200);
    expect(response.headers.has('Content-Range')).toBe(false);
    expect(await bytes(response)).toEqual(file);
  });

  it('announces it, and HEAD stays without a range or a download', async () => {
    wholeFile();
    expect((await get()).headers.get('Accept-Ranges')).toBe('bytes');
    const response = await HEAD(
      new Request(`http://localhost${mediaPath}`, { method: 'HEAD', headers: { range: 'bytes=0-1' } }), params,
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('Accept-Ranges')).toBe('bytes');
    expect(download).toHaveBeenCalledTimes(1);
  });

  it('ends the transfer once the part is sent, without reading the rest', async () => {
    const progress = { sent: 0, closed: false };
    serveFile = (res) => {
      res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': String(90 * MB) });
      res.on('close', () => (progress.closed = true));
      const next = () => {
        while (progress.sent < 90 * MB && !res.destroyed) {
          progress.sent += MB;
          if (!res.write(Buffer.alloc(MB))) return void res.once('drain', next);
        }
        res.end();
      };
      next();
    };
    const response = await get({ range: `bytes=${MB}-${2 * MB - 1}` });
    expect((await bytes(response)).length).toBe(MB);
    await vi.waitFor(() => expect(progress.closed).toBe(true));
    expect(progress.sent).toBeLessThan(25 * MB);
  });

  it.each([200, 206])('refuses a part of a file over the limit (%s)', async (status) => {
    serveFile = (res) => {
      res.writeHead(status, {
        'content-type': 'video/mp4',
        ...(status === 206 ? { 'content-range': `bytes 0-1/${101 * MB}`, 'content-length': '2' } : { 'content-length': String(101 * MB) }),
      });
      res.write('ab');
    };
    expect((await get({ range: 'bytes=0-1' })).status).toBe(413);
  });

  it('does not pass off as a part what the file server does not describe', async () => {
    serveFile = (res) => void res.writeHead(206, { 'content-type': 'video/mp4' }).end('ab');
    expect((await get({ range: 'bytes=0-1' })).status).toBe(500);
  });
});
