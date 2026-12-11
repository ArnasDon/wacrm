import { beforeEach, describe, expect, it, vi } from 'vitest'

let callerRole = 'admin'
let storedConfig: Record<string, unknown> | null = null
const configScopes: [string, unknown][] = []

function builder(table: string) {
  const result = () => {
    if (table === 'profiles') return { data: { account_id: 'acct-1', account_role: callerRole }, error: null }
    if (table === 'accounts') return { data: { id: 'acct-1', name: 'Acme' }, error: null }
    if (table === 'whatsapp_config') return { data: storedConfig, error: null }
    return { data: null, error: null }
  }
  const b: Record<string, unknown> = {}
  b.select = vi.fn(() => b)
  b.eq = vi.fn((column: string, value: unknown) => {
    if (table === 'whatsapp_config') configScopes.push([column, value])
    return b
  })
  b.single = vi.fn(async () => result())
  b.maybeSingle = vi.fn(async () => result())
  return b
}

const supabaseMock = {
  auth: { getUser: vi.fn(async () => ({ data: { user: { id: 'user-1' } }, error: null })) },
  from: vi.fn((table: string) => builder(table)),
}

vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn(async () => supabaseMock) }))

vi.mock('@/lib/whatsapp/encryption', () => ({
  decrypt: vi.fn((value: string) => {
    if (value === 'broken') throw new Error('bad key')
    return 'plaintext-token'
  }),
}))

const meta = vi.hoisted(() => ({
  subscribeWabaToApp: vi.fn(async () => undefined),
  getSubscribedApps: vi.fn(async (): Promise<unknown[]> => [{ whatsapp_business_api_data: { id: '42' } }]),
}))
vi.mock('@/lib/whatsapp/meta-api', () => ({ ...meta, MetaApiError: class extends Error {} }))

import { POST } from './route'
import { __resetRateLimitForTests } from '@/lib/rate-limit'

beforeEach(() => {
  __resetRateLimitForTests()
  callerRole = 'admin'
  configScopes.length = 0
  storedConfig = { waba_id: '900', access_token: 'enc-token', app_id: '42' }
})

describe('POST /api/whatsapp/config/subscribe', () => {
  it.each(['viewer', 'agent'])('refuses the %s role before any Meta call', async (role) => {
    callerRole = role

    const res = await POST()

    expect(res.status).toBe(403)
    expect(meta.subscribeWabaToApp).not.toHaveBeenCalled()
  })

  it("subscribes the caller account's WABA and returns the fresh check", async () => {
    const res = await POST()
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(configScopes).toContainEqual(['account_id', 'acct-1'])
    expect(meta.subscribeWabaToApp).toHaveBeenCalledWith(
      expect.objectContaining({ wabaId: '900', accessToken: 'plaintext-token', signal: expect.any(AbortSignal) }),
    )
    expect(body).toEqual({ success: true, check: { id: 'app_subscribed', status: 'pass', code: 'subscribed' } })
    expect(JSON.stringify(body)).not.toContain('plaintext-token')
  })

  it('answers 404 without a saved configuration', async () => {
    storedConfig = null

    const res = await POST()

    expect(res.status).toBe(404)
    expect(meta.subscribeWabaToApp).not.toHaveBeenCalled()
  })

  it('asks for a WABA id and for a readable token before calling Meta', async () => {
    storedConfig = { waba_id: null, access_token: 'enc-token', app_id: null }
    expect((await POST()).status).toBe(400)

    storedConfig = { waba_id: '900', access_token: 'broken', app_id: null }
    expect((await POST()).status).toBe(400)

    expect(meta.subscribeWabaToApp).not.toHaveBeenCalled()
  })

  it('explains a Meta failure in plain words', async () => {
    meta.subscribeWabaToApp.mockRejectedValueOnce(
      Object.assign(new Error('Permissions error'), { code: 200, httpStatus: 403 }),
    )

    const res = await POST()
    const body = await res.json()

    expect(res.status).toBe(400)
    expect(body.error).toContain('whatsapp_business_management')
    expect(body.meta).toMatchObject({ step: 'subscribe_waba', code: 200 })
  })
})
