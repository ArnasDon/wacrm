import { beforeEach, describe, expect, it, vi } from 'vitest'

let callerRole = 'admin'
let signedIn = true

const configInserts: Record<string, unknown>[] = []
const configUpdates: Record<string, unknown>[] = []
const serviceRoleConfigScopes: [string, unknown][] = []
let userClientConfigWrites = 0
let configDeletes = 0

const STORED_CONFIG = {
  id: 'cfg-1',
  phone_number_id: '111222333',
  waba_id: '444555666',
  access_token: 'enc-token',
  status: 'connected',
  registered_at: null,
  verify_token: null,
  app_id: null,
  app_secret: null,
}

let storedConfig: Omit<typeof STORED_CONFIG, 'registered_at' | 'app_id' | 'app_secret'> & {
  registered_at: string | null
  app_id: string | null
  app_secret: string | null
} | null = null

function makeSupabaseMock() {
  function builder(table: string) {
    const result = () => {
      switch (table) {
        case 'profiles':
          return {
            data: { account_id: 'acct-1', account_role: callerRole },
            error: null,
          }
        case 'accounts':
          return { data: { id: 'acct-1', name: 'Acme' }, error: null }
        case 'whatsapp_config':
          return { data: storedConfig, error: null }
        default:
          return { data: null, error: null }
      }
    }

    const b: Record<string, unknown> = {}
    const chain = () => b
    for (const m of ['select', 'eq', 'neq']) b[m] = vi.fn(chain)
    b.insert = vi.fn(() => {
      if (table === 'whatsapp_config') userClientConfigWrites += 1
      return b
    })
    b.update = vi.fn(() => {
      if (table === 'whatsapp_config') userClientConfigWrites += 1
      return b
    })
    b.delete = vi.fn(() => {
      if (table === 'whatsapp_config') configDeletes += 1
      return b
    })
    b.single = vi.fn(async () => result())
    b.maybeSingle = vi.fn(async () => result())
    b.then = (resolve: (v: unknown) => unknown) => resolve({ data: null, error: null })
    return b
  }

  return {
    auth: {
      getUser: vi.fn(async () =>
        signedIn
          ? { data: { user: { id: 'user-1' } }, error: null }
          : { data: { user: null }, error: { message: 'no session' } },
      ),
    },
    from: vi.fn((table: string) => builder(table)),
  }
}

let supabaseMock = makeSupabaseMock()

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => supabaseMock),
}))

const serviceRole = vi.hoisted(() => ({ lookups: 0 }))

vi.mock('@supabase/supabase-js', () => ({
  createClient: vi.fn(() => ({
    from: vi.fn((table: string) => {
      serviceRole.lookups += 1
      const b: Record<string, unknown> = {}
      for (const m of ['select', 'neq']) b[m] = vi.fn(() => b)
      b.eq = vi.fn((column: string, value: unknown) => {
        if (table === 'whatsapp_config') serviceRoleConfigScopes.push([column, value])
        return b
      })
      b.insert = vi.fn((row: Record<string, unknown>) => {
        if (table === 'whatsapp_config') configInserts.push(row)
        return b
      })
      b.update = vi.fn((patch: Record<string, unknown>) => {
        if (table === 'whatsapp_config') configUpdates.push(patch)
        return b
      })
      b.maybeSingle = vi.fn(async () => ({ data: null, error: null }))
      b.then = (resolve: (v: unknown) => unknown) => resolve({ data: null, error: null })
      return b
    }),
  })),
}))

vi.mock('@/lib/whatsapp/encryption', () => ({
  decrypt: vi.fn((value: string) => (value.startsWith('enc(') ? value.slice(4, -1) : 'plaintext-token')),
  encrypt: vi.fn((value: string) => `enc(${value})`),
}))

const FakeMetaApiError = vi.hoisted(
  () =>
    class FakeMetaApiError extends Error {
      code: number | null
      httpStatus: number
      constructor(message: string, fields: { code: number; httpStatus: number }) {
        super(message)
        this.code = fields.code
        this.httpStatus = fields.httpStatus
      }
    },
)

const VALID_DEBUG = {
  isValid: true,
  appId: '987654321',
  expiresAtSeconds: 0,
  scopes: ['whatsapp_business_messaging', 'whatsapp_business_management'],
}

const meta = vi.hoisted(() => ({
  verifyPhoneNumber: vi.fn(async () => ({ id: '111222333', display_phone_number: '+1 555 0100' })),
  listWabaPhoneNumbers: vi.fn(async () => [{ id: '111222333' }]),
  registerPhoneNumber: vi.fn(async () => ({ success: true })),
  subscribeWabaToApp: vi.fn(async () => ({ success: true })),
  getSubscribedApps: vi.fn(async (): Promise<unknown[]> => [
    { whatsapp_business_api_data: { id: '987654321' } },
  ]),
  debugAccessToken: vi.fn(async (): Promise<unknown> => ({
    isValid: true,
    appId: '987654321',
    expiresAtSeconds: 0,
    scopes: ['whatsapp_business_messaging', 'whatsapp_business_management'],
  })),
}))
vi.mock('@/lib/whatsapp/meta-api', () => ({ ...meta, MetaApiError: FakeMetaApiError }))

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
    meta.getSubscribedApps.mock.calls.length +
    meta.debugAccessToken.mock.calls.length
  )
}

beforeEach(() => {
  __resetRateLimitForTests()
  callerRole = 'admin'
  signedIn = true
  storedConfig = null
  configInserts.length = 0
  configUpdates.length = 0
  configDeletes = 0
  serviceRoleConfigScopes.length = 0
  userClientConfigWrites = 0
  serviceRole.lookups = 0
  supabaseMock = makeSupabaseMock()
  for (const fn of Object.values(meta)) fn.mockClear()
})

describe('POST /api/whatsapp/config', () => {
  it.each(['viewer', 'agent'])('refuses the %s role before any Meta call', async (role) => {
    callerRole = role

    const res = await saveConfig()

    expect(res.status).toBe(403)
    expect(metaCallCount()).toBe(0)
    expect(serviceRole.lookups).toBe(0)
    expect(configInserts).toHaveLength(0)
    expect(configUpdates).toHaveLength(0)
  })

  it('answers 401 without a session and calls nothing', async () => {
    signedIn = false

    const res = await saveConfig()

    expect(res.status).toBe(401)
    expect(metaCallCount()).toBe(0)
    expect(serviceRole.lookups).toBe(0)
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
    expect(configInserts).toHaveLength(1)
    expect(configInserts[0]).toMatchObject({ account_id: 'acct-1', user_id: 'user-1' })
  })
})

describe('POST /api/whatsapp/config write path', () => {
  it('inserts a new config through the service role, never the caller session', async () => {
    const res = await saveConfig()

    expect(res.status).toBe(200)
    expect(configInserts).toHaveLength(1)
    expect(userClientConfigWrites).toBe(0)
  })

  it('updates an existing config through the service role, scoped to the caller account', async () => {
    storedConfig = { ...STORED_CONFIG, registered_at: null }

    const res = await saveConfig()

    expect(res.status).toBe(200)
    expect(configUpdates).toHaveLength(1)
    expect(userClientConfigWrites).toBe(0)
    expect(serviceRoleConfigScopes).toContainEqual(['account_id', 'acct-1'])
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
    expect(configUpdates).toHaveLength(1)
    expect(configUpdates[0]).toMatchObject({
      phone_number_id: '999888777',
      registered_at: null,
    })
  })

  it('keeps registered_at when the same registered number is saved without a PIN', async () => {
    storedConfig = { ...STORED_CONFIG, registered_at: REGISTERED_AT }

    const res = await saveConfig({ pin: undefined })
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body).toMatchObject({ success: true, registered: true, registration_skipped: false })
    expect(meta.registerPhoneNumber).not.toHaveBeenCalled()
    expect(configUpdates[0]).toMatchObject({ registered_at: REGISTERED_AT })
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

const APP_SECRET = 'a1b2c3d4e5f60718293a4b5c6d7e8f90'

function checkFor(body: { checks?: { id: string }[] }, id: string) {
  return body.checks?.find((check) => check.id === id)
}

describe('POST /api/whatsapp/config app credentials', () => {
  it('stores the App Secret encrypted and never sends it back', async () => {
    const res = await saveConfig({ app_id: '987654321', app_secret: APP_SECRET })
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(configInserts[0]).toMatchObject({ app_id: '987654321', app_secret: `enc(${APP_SECRET})` })
    expect(JSON.stringify(body)).not.toContain(APP_SECRET)
    expect(body).toMatchObject({ app_id: '987654321', has_app_secret: true })
    expect(meta.debugAccessToken).toHaveBeenCalledWith(
      expect.objectContaining({ inputToken: 'caller-supplied-token', appId: '987654321', appSecret: APP_SECRET }),
    )
    expect(checkFor(body, 'app_credentials')).toMatchObject({ status: 'pass' })
    expect(checkFor(body, 'app_subscribed')).toMatchObject({ status: 'pass', code: 'subscribed' })
  })

  it('debugs with the stored secret and leaves it untouched when the field is left out', async () => {
    storedConfig = { ...STORED_CONFIG, app_id: '987654321', app_secret: `enc(${APP_SECRET})` }

    const res = await saveConfig({ app_id: undefined })
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(meta.debugAccessToken).toHaveBeenCalledWith(expect.objectContaining({ appSecret: APP_SECRET }))
    expect(configUpdates[0]).not.toHaveProperty('app_secret')
    expect(configUpdates[0]).not.toHaveProperty('app_id')
    expect(body).toMatchObject({ has_app_secret: true, app_id: '987654321' })
    expect(JSON.stringify(body)).not.toContain(APP_SECRET)
  })

  it('removes the stored secret when the caller sends null', async () => {
    storedConfig = { ...STORED_CONFIG, app_id: '987654321', app_secret: `enc(${APP_SECRET})` }

    const res = await saveConfig({ app_secret: null })
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(configUpdates[0]).toMatchObject({ app_secret: null })
    expect(body.has_app_secret).toBe(false)
    expect(meta.debugAccessToken).not.toHaveBeenCalled()
  })

  it.each([
    [{ app_id: '12ab' }, 'app_id'],
    [{ app_secret: 'too short' }, 'app_secret'],
  ])('rejects %o before any Meta call', async (overrides, field) => {
    const res = await saveConfig(overrides)

    expect(res.status).toBe(400)
    expect((await res.json()).field).toBe(field)
    expect(metaCallCount()).toBe(0)
    expect(configInserts).toHaveLength(0)
  })

  it('blocks the save when Meta says the token is invalid', async () => {
    meta.debugAccessToken.mockResolvedValueOnce({ ...VALID_DEBUG, isValid: false })

    const res = await saveConfig({ app_id: '987654321', app_secret: APP_SECRET })
    const body = await res.json()

    expect(res.status).toBe(400)
    expect(checkFor(body, 'token')).toMatchObject({ status: 'fail', code: 'token_invalid' })
    expect(meta.registerPhoneNumber).not.toHaveBeenCalled()
    expect(meta.subscribeWabaToApp).not.toHaveBeenCalled()
    expect(configInserts).toHaveLength(0)
  })

  it('blocks the save when Meta rejects the App ID or App Secret', async () => {
    meta.debugAccessToken.mockRejectedValueOnce(new FakeMetaApiError('bad app', { code: 101, httpStatus: 400 }))

    const res = await saveConfig({ app_id: '987654321', app_secret: APP_SECRET })
    const body = await res.json()

    expect(res.status).toBe(400)
    expect(checkFor(body, 'app_credentials')).toMatchObject({ status: 'fail', code: 'app_credentials_rejected' })
    expect(configInserts).toHaveLength(0)
    expect(JSON.stringify(body)).not.toContain(APP_SECRET)
  })

  it('saves with warnings for missing permissions, an expiry and an unsubscribed app', async () => {
    meta.debugAccessToken.mockResolvedValueOnce({
      ...VALID_DEBUG,
      expiresAtSeconds: 1_800_000_000,
      scopes: ['whatsapp_business_messaging'],
    })
    meta.getSubscribedApps.mockResolvedValueOnce([])

    const res = await saveConfig({ app_id: '987654321', app_secret: APP_SECRET })
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.success).toBe(true)
    expect(configInserts).toHaveLength(1)
    expect(checkFor(body, 'scopes')).toMatchObject({ status: 'warn', code: 'scopes_missing' })
    expect(checkFor(body, 'expiry')).toMatchObject({ status: 'warn', code: 'expires_at' })
    expect(checkFor(body, 'app_subscribed')).toMatchObject({ status: 'warn', code: 'not_subscribed' })
  })

  it('skips the permission checks without an App Secret and still saves', async () => {
    const res = await saveConfig()
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(meta.debugAccessToken).not.toHaveBeenCalled()
    expect(checkFor(body, 'app_credentials')).toMatchObject({ status: 'skipped' })
    expect(body.has_app_secret).toBe(false)
  })
})

describe('GET /api/whatsapp/config app credentials', () => {
  it('says whether an App Secret is saved without returning it', async () => {
    callerRole = 'viewer'
    storedConfig = { ...STORED_CONFIG, app_id: '987654321', app_secret: `enc(${APP_SECRET})` }

    const res = await GET()
    const body = await res.json()

    expect(body).toMatchObject({ connected: true, has_app_secret: true, app_id: '987654321' })
    expect(JSON.stringify(body)).not.toContain(APP_SECRET)
  })
})
