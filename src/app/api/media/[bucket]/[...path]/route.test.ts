import { beforeEach, describe, expect, it, vi } from 'vitest'

const ACCOUNT = '11111111-2222-3333-4444-555555555555'
const OTHER = '99999999-8888-7777-6666-555555555555'
const TEAMMATE = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'
const STRANGER = 'ffffffff-bbbb-cccc-dddd-eeeeeeeeeeee'

const h = vi.hoisted(() => ({
  session: 'member' as 'member' | 'none',
  apiKeyAccount: null as string | null,
  signed: [] as { bucket: string; path: string; ttl: number }[],
  signError: false,
  deleted: [] as { publicId: string; resourceType: string }[],
}))

vi.mock('@/lib/auth/account', () => ({
  getCurrentAccount: vi.fn(async () => {
    if (h.session === 'none') throw Object.assign(new Error('unauthorized'), { status: 401 })
    return { accountId: ACCOUNT, userId: TEAMMATE }
  }),
  toErrorResponse: vi.fn((err: { status?: number }) =>
    Response.json({ error: 'auth' }, { status: err.status ?? 500 }),
  ),
}))

vi.mock('@/lib/auth/api-context', () => ({
  requireApiKey: vi.fn(async () => {
    if (!h.apiKeyAccount) throw Object.assign(new Error('bad key'), { status: 401 })
    return { accountId: h.apiKeyAccount }
  }),
}))

vi.mock('@/lib/api/v1/respond', () => ({
  toApiErrorResponse: vi.fn((err: { status?: number }) =>
    Response.json({ error: 'api' }, { status: err.status ?? 500 }),
  ),
}))

vi.mock('@/lib/db/repositories/account.repo', () => ({
  resolveUserAccountId: vi.fn(async (userId: string) =>
    userId === TEAMMATE ? ACCOUNT : userId === STRANGER ? OTHER : null,
  ),
}))

vi.mock('@/lib/db/repositories/platform.repo', () => ({
  getMediaAssetByLogicalKey: vi.fn(
    async (accountId: string, bucket: string, path: string) => {
      if (h.signError) return null
      return {
        _id: 'asset-1',
        accountId,
        bucket,
        path,
        logicalKey: `${bucket}/${path}`,
        publicId: `wacrm/${bucket}/${path}`.replace(/\.[^./]+$/, ''),
        resourceType: bucket === 'avatars' ? 'image' : 'image',
        deliveryType: 'authenticated',
        format: path.split('.').pop() ?? 'jpg',
        mimeType: 'image/jpeg',
        bytes: 123,
        createdByUserId: TEAMMATE,
      }
    },
  ),
  deleteMediaAssetByLogicalKey: vi.fn(async () => true),
}))

vi.mock('@/lib/storage/cloudinary', () => ({
  signAuthenticatedDownloadUrl: vi.fn(
    (params: { publicId: string; resourceType: string; format: string | null; expiresInSeconds: number }) => {
      const prefix = 'wacrm/'
      const withoutPrefix = params.publicId.startsWith(prefix)
        ? params.publicId.slice(prefix.length)
        : params.publicId
      const slash = withoutPrefix.indexOf('/')
      const bucket = withoutPrefix.slice(0, slash)
      const pathNoExt = withoutPrefix.slice(slash + 1)
      const path = params.format ? `${pathNoExt}.${params.format}` : pathNoExt
      h.signed.push({ bucket, path, ttl: params.expiresInSeconds })
      return `https://api.cloudinary.com/v1_1/demo/${params.resourceType}/download?public_id=${params.publicId}&ttl=${params.expiresInSeconds}`
    },
  ),
  deleteAuthenticatedAsset: vi.fn(async (params: { publicId: string; resourceType: string }) => {
    h.deleted.push(params)
  }),
}))

import { DELETE, GET } from './route'

function call(bucket: string, path: string[], headers: Record<string, string> = {}) {
  const request = new Request(`http://localhost/api/media/${bucket}/${path.join('/')}`, { headers })
  return GET(request, { params: Promise.resolve({ bucket, path }) })
}

beforeEach(() => {
  h.session = 'member'
  h.apiKeyAccount = null
  h.signed = []
  h.signError = false
  h.deleted = []
})

describe('GET /api/media/[bucket]/[...path]', () => {
  it('redirects a member to a short-lived signed URL for their account media', async () => {
    const res = await call('chat-media', [`account-${ACCOUNT}`, 'inbound', '1-a.jpg'])
    expect(res.status).toBe(302)
    expect(res.headers.get('location')).toContain('https://api.cloudinary.com/v1_1/demo/image/download')
    expect(res.headers.get('location')).toContain(`ttl=${15 * 60}`)
    expect(res.headers.get('cache-control')).toMatch(/^private/)
    expect(res.headers.get('referrer-policy')).toBe('no-referrer')
    expect(h.signed).toEqual([
      { bucket: 'chat-media', path: `account-${ACCOUNT}/inbound/1-a.jpg`, ttl: 15 * 60 },
    ])
  })

  it("lets a member read a teammate's avatar", async () => {
    const res = await call('avatars', [TEAMMATE, 'avatar-1.png'])
    expect(res.status).toBe(302)
  })

  it("refuses another account's media without signing it", async () => {
    const res = await call('chat-media', [`account-${OTHER}`, '1-a.jpg'])
    expect(res.status).toBe(404)
    expect(h.signed).toHaveLength(0)
  })

  it("refuses an avatar of a user in another account", async () => {
    const res = await call('avatars', [STRANGER, 'avatar-1.png'])
    expect(res.status).toBe(404)
    expect(h.signed).toHaveLength(0)
  })

  it.each([
    [[`account-${ACCOUNT}`, '..', `account-${OTHER}`, 'x.png']],
    [[`account-${ACCOUNT}`, '%2e%2e', `account-${OTHER}`, 'x.png']],
    [[`account-${ACCOUNT}`, `..%2faccount-${OTHER}%2fx.png`]],
  ])('refuses path traversal %j', async (path) => {
    const res = await call('chat-media', path)
    expect(res.status).toBe(404)
    expect(h.signed).toHaveLength(0)
  })

  it('refuses buckets outside the media set', async () => {
    const res = await call('secrets', [`account-${ACCOUNT}`, 'x.png'])
    expect(res.status).toBe(404)
  })

  it('returns 401 without a session', async () => {
    h.session = 'none'
    const res = await call('chat-media', [`account-${ACCOUNT}`, '1-a.jpg'])
    expect(res.status).toBe(401)
    expect(h.signed).toHaveLength(0)
  })

  it("authorizes API keys against the key's account", async () => {
    h.apiKeyAccount = ACCOUNT
    const ok = await call('chat-media', [`account-${ACCOUNT}`, '1-a.jpg'], {
      authorization: 'Bearer wacrm_live_x',
    })
    expect(ok.status).toBe(302)

    h.apiKeyAccount = OTHER
    const refused = await call('chat-media', [`account-${ACCOUNT}`, '1-a.jpg'], {
      authorization: 'Bearer wacrm_live_x',
    })
    expect(refused.status).toBe(404)
  })

  it('returns 404 when the object does not exist', async () => {
    h.signError = true
    const res = await call('chat-media', [`account-${ACCOUNT}`, 'gone.jpg'])
    expect(res.status).toBe(404)
  })

  it('deletes an owned account media object and refuses foreign avatars', async () => {
    const foreignAvatar = await DELETE(
      new Request(`http://localhost/api/media/avatars/${STRANGER}/avatar-1.png`, { method: 'DELETE' }),
      { params: Promise.resolve({ bucket: 'avatars', path: [STRANGER, 'avatar-1.png'] }) },
    )
    expect(foreignAvatar.status).toBe(404)
    expect(h.deleted).toHaveLength(0)

    const ok = await DELETE(
      new Request(`http://localhost/api/media/chat-media/account-${ACCOUNT}/1-a.jpg`, { method: 'DELETE' }),
      { params: Promise.resolve({ bucket: 'chat-media', path: [`account-${ACCOUNT}`, '1-a.jpg'] }) },
    )
    expect(ok.status).toBe(204)
    expect(h.deleted).toHaveLength(1)
  })
})
