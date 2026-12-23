import { beforeEach, describe, expect, it, vi } from 'vitest';

const ACCOUNT = '11111111-2222-3333-4444-555555555555';
const USER = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';

const h = vi.hoisted(() => ({
  authenticated: true,
  uploaded: [] as Array<Record<string, unknown>>,
  persisted: [] as Array<Record<string, unknown>>,
}));

vi.mock('@/lib/auth/account', () => ({
  getCurrentAccount: vi.fn(async () => {
    if (!h.authenticated) {
      throw Object.assign(new Error('Unauthorized'), { status: 401 });
    }
    return { accountId: ACCOUNT, userId: USER };
  }),
  toErrorResponse: vi.fn((err: { status?: number }) =>
    Response.json({ error: 'auth' }, { status: err.status ?? 500 }),
  ),
}));

vi.mock('@/lib/storage/cloudinary', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/storage/cloudinary')>();
  return {
    ...actual,
    uploadAuthenticatedAsset: vi.fn(async (params: Record<string, unknown>) => {
      h.uploaded.push(params);
      return {
        publicId: `wacrm/${params.bucket}/${params.path}`.replace(/\.[^./]+$/, ''),
        resourceType: actual.resourceTypeForMime(String(params.mimeType)),
        deliveryType: 'authenticated',
        format: 'png',
        bytes: (params.buffer as Buffer).byteLength,
      };
    }),
  };
});

vi.mock('@/lib/db/repositories/platform.repo', () => ({
  upsertMediaAsset: vi.fn(async (accountId: string, input: Record<string, unknown>) => {
    h.persisted.push({ accountId, ...input });
    return { _id: 'asset-1', accountId, ...input };
  }),
}));

import { POST } from './route';

function makeFormRequest(bucket: string, file?: File): Request {
  const fd = new FormData();
  fd.append('bucket', bucket);
  if (file) fd.append('file', file);
  return new Request('http://localhost/api/media/upload', { method: 'POST', body: fd });
}

beforeEach(() => {
  h.authenticated = true;
  h.uploaded = [];
  h.persisted = [];
});

describe('POST /api/media/upload', () => {
  it('returns 401 when unauthenticated', async () => {
    h.authenticated = false;
    const res = await POST(
      makeFormRequest('chat-media', new File(['abc'], 'a.png', { type: 'image/png' })),
    );
    expect(res.status).toBe(401);
    expect(h.uploaded).toHaveLength(0);
  });

  it('rejects disallowed buckets and MIME types server-side', async () => {
    const badBucket = await POST(
      makeFormRequest('secrets', new File(['abc'], 'a.png', { type: 'image/png' })),
    );
    expect(badBucket.status).toBe(400);

    const badMime = await POST(
      makeFormRequest('avatars', new File(['abc'], 'evil.html', { type: 'text/html' })),
    );
    expect(badMime.status).toBe(415);
    expect(h.uploaded).toHaveLength(0);
  });

  it('enforces the 2 MB avatar limit server-side', async () => {
    const big = new Uint8Array(2 * 1024 * 1024 + 1);
    const res = await POST(
      makeFormRequest('avatars', new File([big], 'big.png', { type: 'image/png' })),
    );
    expect(res.status).toBe(413);
    expect(h.uploaded).toHaveLength(0);
  });

  it('stores authenticated media under the verified account path and records metadata', async () => {
    const res = await POST(
      makeFormRequest('chat-media', new File(['hello'], 'photo.png', { type: 'image/png' })),
    );
    expect(res.status).toBe(201);
    const body = (await res.json()) as { mediaUrl: string; path: string };
    expect(body.path.startsWith(`account-${ACCOUNT}/`)).toBe(true);
    expect(body.mediaUrl).toBe(`/api/media/chat-media/${body.path}`);
    expect(h.uploaded).toHaveLength(1);
    expect(h.persisted).toHaveLength(1);
    expect(h.persisted[0]).toMatchObject({
      accountId: ACCOUNT,
      bucket: 'chat-media',
      resourceType: 'image',
      mimeType: 'image/png',
      createdByUserId: USER,
    });
  });
});
