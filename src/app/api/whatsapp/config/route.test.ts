import { beforeEach, describe, expect, it, vi } from 'vitest'

let callerRole = 'admin'
let signedIn = true

const configUpserts: Array<{ accountId: string; userId: string; input: Record<string, unknown> }> = []
let configDeletes = 0
let claimedLookups = 0

const STORED_CONFIG = {
  id: 'cfg-1',
  phone_number_id: '111222333',
  waba_id: '444555666',
  access_token: 'enc-token',
  status: 'connected',
  registered_at: null as string | null,
  verify_token: null as string | null,
}

let storedConfig: typeof STORED_CONFIG | null = null

vi.mock('next/headers', () => ({
  headers: vi.fn(async () => new Headers()),
  cookies: vi.fn(async () => ({ getAll: () => [], set: () => {} })),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({})),
}))

vi.mock('@/lib/auth/auth', () => ({
  getSessionFromHeaders: vi.fn(async () =>
    signedIn
      ? { user: { id: 'user-1', email: 'a@test.com', name: 'Admin', emailVerified: true }, sessionId: 's-1' }
      : null,
  ),
}))

vi.mock('@/lib/db/repositories/account.repo', () => ({
  getAccountContextByUserId: vi.fn(async () => ({
    userId: 'user-1',
    accountId: 'acct-1',
    role: callerRole,
    account: { id: 'acct-1', name: 'Acme' },
  })),
  ensurePersonalAccountForUser: vi.fn(async () => ({})),
  resolveUserAccountId: vi.fn(async () => 'acct-1'),
}))

vi.mock('@/lib/db/repositories/whatsapp.repo', () => ({
  getWhatsappConfig: vi.fn(async () => storedConfig),
  findPhoneNumberIdClaimedByOtherAccount: vi.fn(async () => {
    claimedLookups += 1
    return null
  }),
  upsertWhatsappConfig: vi.fn(
    async (accountId: string, userId: string, input: Record<string, unknown>) => {
      configUpserts.push({ accountId, userId, input })
      return input
    },
  ),
  deleteWhatsappConfig: vi.fn(async () => {
    configDeletes += 1
    return true
  }),
}))

vi.mock('@/lib/whatsapp/encryption', () => ({
  decrypt: vi.fn(() => 'plaintext-token'),
  encrypt: vi.fn(() => 'enc-token'),
}))

const meta = vi.hoisted(() => ({
  verifyPhoneNumber: vi.fn(async () => ({ id: '111222333', display_phone_number: '+1 555 0100' })),
  listWabaPhoneNumbers: vi.fn(async () => [{ id: '111222333' }]),
  registerPhoneNumber: vi.fn(async () => ({ success: true })),
  subscribeWabaToApp: vi.fn(async () => ({ success: true })),
  getSubscribedApps: vi.fn(async () => []),
}))
vi.mock('@/lib/whatsapp/meta-api', () => meta)

import { DELETE, GET, POST } from './route'
import { __resetRateLimitForTests } from '@/lib/rate-limit'

function saveConfig(overrides: Record<string, unknown> = {}) {
  return POST(
    new Request('http://localhost/api/whatsapp/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        phone_number_id: '111222333',
        waba_id: '444555666',
        access_token: 'caller-supplied-token',
        pin: '123456',
        ...overrides,
      }),
    }),
  )
}

function metaCallCount() {
  return (
    meta.verifyPhoneNumber.mock.calls.length +
    meta.listWabaPhoneNumbers.mock.calls.length +
    meta.registerPhoneNumber.mock.calls.length +
    meta.subscribeWabaToApp.mock.calls.length +
    meta.getSubscribedApps.mock.calls.length
  )
}

beforeEach(() => {
  __resetRateLimitForTests()
  callerRole = 'admin'
  signedIn = true
  storedConfig = null
  configUpserts.length = 0
  configDeletes = 0
  claimedLookups = 0
  for (const fn of Object.values(meta)) fn.mockClear()
})

describe('POST /api/whatsapp/config', () => {
  it.each(['viewer', 'agent'])('refuses the %s role before any Meta call', async (role) => {
    callerRole = role
    const res = await saveConfig()
    expect(res.status).toBe(403)
    expect(metaCallCount()).toBe(0)
    expect(claimedLookups).toBe(0)
    expect(configUpserts).toHaveLength(0)
  })

  it('answers 401 without a session and calls nothing', async () => {
    signedIn = false
    const res = await saveConfig()
    expect(res.status).toBe(401)
    expect(metaCallCount()).toBe(0)
    expect(claimedLookups).toBe(0)
  })

  it.each(['admin', 'owner'])('lets the %s role verify, register, subscribe and save', async (role) => {
    callerRole = role
    const res = await saveConfig()
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body).toMatchObject({ success: true, saved: true, registered: true })
    expect(meta.verifyPhoneNumber).toHaveBeenCalledTimes(1)
    expect(meta.listWabaPhoneNumbers).toHaveBeenCalledTimes(1)
    expect(meta.registerPhoneNumber).toHaveBeenCalledTimes(1)
    expect(meta.subscribeWabaToApp).toHaveBeenCalledTimes(1)
    expect(configUpserts).toHaveLength(1)
    expect(configUpserts[0]).toMatchObject({ accountId: 'acct-1', userId: 'user-1' })
  })
})

describe('POST /api/whatsapp/config registration state', () => {
  const REGISTERED_AT = '2026-01-01T00:00:00.000Z'

  it('clears registered_at when the phone number changes and no PIN is given', async () => {
    storedConfig = { ...STORED_CONFIG, registered_at: REGISTERED_AT }
    meta.verifyPhoneNumber.mockResolvedValueOnce({
      id: '999888777',
      display_phone_number: '+1 555 0199',
    })
    meta.listWabaPhoneNumbers.mockResolvedValueOnce([{ id: '999888777' }])

    const res = await saveConfig({ phone_number_id: '999888777', pin: undefined })
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body).toMatchObject({
      success: true,
      saved: true,
      registered: false,
      registration_skipped: true,
    })
    expect(meta.registerPhoneNumber).not.toHaveBeenCalled()
    expect(configUpserts[0].input).toMatchObject({
      phoneNumberId: '999888777',
      registeredAt: null,
    })
  })

  it('keeps registered_at when the same registered number is saved without a PIN', async () => {
    storedConfig = { ...STORED_CONFIG, registered_at: REGISTERED_AT }
    const res = await saveConfig({ pin: undefined })
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body).toMatchObject({ success: true, registered: true, registration_skipped: false })
    expect(meta.registerPhoneNumber).not.toHaveBeenCalled()
    expect(configUpserts[0].input.registeredAt).toEqual(new Date(REGISTERED_AT))
  })
})

describe('DELETE /api/whatsapp/config', () => {
  it.each(['viewer', 'agent'])('refuses the %s role and deletes nothing', async (role) => {
    callerRole = role
    storedConfig = STORED_CONFIG
    const res = await DELETE()
    expect(res.status).toBe(403)
    expect(configDeletes).toBe(0)
  })

  it('lets an admin reset the configuration', async () => {
    storedConfig = STORED_CONFIG
    const res = await DELETE()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: true })
    expect(configDeletes).toBe(1)
  })
})

describe('GET /api/whatsapp/config', () => {
  it('stays readable for a viewer and never returns the token', async () => {
    callerRole = 'viewer'
    storedConfig = STORED_CONFIG
    const res = await GET()
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.connected).toBe(true)
    expect(JSON.stringify(body)).not.toContain('plaintext-token')
    expect(JSON.stringify(body)).not.toContain('enc-token')
  })
})
