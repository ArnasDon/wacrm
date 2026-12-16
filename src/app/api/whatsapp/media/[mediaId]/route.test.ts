import { beforeEach, describe, expect, it, vi } from 'vitest';
import { requireRole } from '@/lib/auth/account';
import { downloadMedia, getMediaUrl } from '@/lib/whatsapp/meta-api';
import { GET, HEAD } from './route';

vi.mock('@/lib/auth/account', () => ({
  requireRole: vi.fn(),
  toErrorResponse: (error: { status: number }) => new Response(null, { status: error.status }),
}));
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => ({ from }) }));
vi.mock('@/lib/whatsapp/encryption', () => ({ decrypt: () => 'meta-token' }));
vi.mock('@/lib/whatsapp/meta-api', () => ({
  downloadMedia: vi.fn(),
  getMediaUrl: vi.fn(),
}));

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

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireRole).mockResolvedValue({
    accountId: 'allowed-account',
    supabase: { from, rpc: async () => ({ data: true, error: null }) },
  } as unknown as Awaited<ReturnType<typeof requireRole>>);
  messageLookup.maybeSingle.mockResolvedValue({ data: { id: 'inbox-message' }, error: null });
  configLookup.single.mockResolvedValue({ data: { access_token: 'encrypted' }, error: null });
  vi.mocked(getMediaUrl).mockResolvedValue({
    url: 'https://lookaside.fbsbx.com/opaque_123',
    mimeType: 'application/pdf',
  });
  vi.mocked(downloadMedia).mockResolvedValue({
    buffer: Buffer.from('%PDF-1.7 fixture'),
    contentType: 'application/octet-stream',
  });
});

describe('authenticated WhatsApp media proxy', () => {
  it('returns MIME metadata for an owned historical message without fetching its bytes', async () => {
    const response = await HEAD(
      new Request(`http://localhost${mediaPath}`, { method: 'HEAD' }),
      params,
    );

    expect(requireRole).toHaveBeenCalledWith('viewer');
    expect(messageLookup.eq).toHaveBeenCalledWith('media_url', mediaPath);
    expect(messageLookup.eq).toHaveBeenCalledWith('conversations.account_id', 'allowed-account');
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('application/pdf');
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(await response.text()).toBe('');
    expect(downloadMedia).not.toHaveBeenCalled();
  });

  it('uses the stored Meta MIME when the CDN sends generic bytes', async () => {
    const response = await GET(new Request(`http://localhost${mediaPath}`), params);

    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('application/pdf');
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(response.headers.get('Content-Disposition')).toBe('inline; filename="opaque_123.pdf"');
    expect(await response.text()).toBe('%PDF-1.7 fixture');
  });

  it('does not resolve media without a matching message in the active account', async () => {
    messageLookup.maybeSingle.mockResolvedValue({ data: null, error: null });

    const response = await GET(new Request(`http://localhost${mediaPath}`), params);

    expect(response.status).toBe(404);
    expect(from).not.toHaveBeenCalledWith('whatsapp_config');
    expect(getMediaUrl).not.toHaveBeenCalled();
  });

  it('does not resolve media for anonymous requests', async () => {
    vi.mocked(requireRole).mockRejectedValue({ status: 401 });

    const response = await HEAD(
      new Request(`http://localhost${mediaPath}`, { method: 'HEAD' }),
      params,
    );

    expect(response.status).toBe(401);
    expect(from).not.toHaveBeenCalled();
    expect(getMediaUrl).not.toHaveBeenCalled();
  });
});
