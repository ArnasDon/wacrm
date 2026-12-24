import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const templateUpdates: { id: string; patch: Record<string, unknown> }[] = []
const templateInserts: { accountId: string; userId: string; input: Record<string, unknown> }[] = []
let existingTemplate: { id: string } | null = null

vi.mock('next/headers', () => ({
  headers: vi.fn(async () => new Headers()),
  cookies: vi.fn(async () => ({ getAll: () => [], set: () => {} })),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({})),
}))

vi.mock('@/lib/auth/auth', () => ({
  getSessionFromHeaders: vi.fn(async () => ({
    user: { id: 'syncing-admin', email: 'a@test.com', name: 'Admin', emailVerified: true },
    sessionId: 's-1',
  })),
}))

vi.mock('@/lib/db/repositories/account.repo', () => ({
  getAccountContextByUserId: vi.fn(async () => ({
    userId: 'syncing-admin',
    accountId: 'acct-1',
    role: 'admin',
    account: { id: 'acct-1', name: 'Acme' },
  })),
  ensurePersonalAccountForUser: vi.fn(async () => ({})),
  resolveUserAccountId: vi.fn(async () => 'acct-1'),
}))

vi.mock('@/lib/db/repositories/whatsapp.repo', () => ({
  getWhatsappConfig: vi.fn(async () => ({
    id: 'cfg-1',
    account_id: 'acct-1',
    waba_id: 'WABA-1',
    access_token: 'enc',
  })),
  findMessageTemplateByNameLanguage: vi.fn(async () => existingTemplate),
  updateMessageTemplate: vi.fn(async (_accountId: string, id: string, patch: Record<string, unknown>) => {
    templateUpdates.push({ id, patch })
    return { id, ...patch }
  }),
  createMessageTemplate: vi.fn(async (accountId: string, userId: string, input: Record<string, unknown>) => {
    templateInserts.push({ accountId, userId, input })
    return { id: 'new-1', ...input }
  }),
}))

vi.mock('@/lib/whatsapp/encryption', () => ({
  decrypt: vi.fn(() => 'plaintext-token'),
  encrypt: vi.fn(() => 'enc'),
  isLegacyFormat: vi.fn(() => false),
}))

import { POST } from './route'
import { __resetRateLimitForTests } from '@/lib/rate-limit'

const META_TEMPLATE = {
  id: 'meta-1',
  name: 'order_update',
  language: 'en_US',
  status: 'APPROVED',
  category: 'UTILITY',
  components: [{ type: 'BODY', text: 'Hello {{1}}' }],
}

beforeEach(() => {
  __resetRateLimitForTests()
  templateUpdates.length = 0
  templateInserts.length = 0
  existingTemplate = null
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ data: [META_TEMPLATE] }), { status: 200 })),
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('POST /api/whatsapp/templates/sync', () => {
  it('updates an existing row without taking over its author', async () => {
    existingTemplate = { id: 'local-1' }

    const res = await POST()
    const body = await res.json()

    expect(body).toMatchObject({ success: true, updated: 1, inserted: 0 })
    expect(templateUpdates).toHaveLength(1)
    expect(templateUpdates[0].id).toBe('local-1')
    expect(templateUpdates[0].patch).not.toHaveProperty('user_id')
    expect(templateUpdates[0].patch).toMatchObject({
      metaTemplateId: 'meta-1',
      status: 'APPROVED',
    })
  })

  it('records the syncing admin as the author of a newly imported row', async () => {
    const res = await POST()
    const body = await res.json()

    expect(body).toMatchObject({ success: true, inserted: 1, updated: 0 })
    expect(templateInserts[0]).toMatchObject({
      accountId: 'acct-1',
      userId: 'syncing-admin',
      input: expect.objectContaining({ name: 'order_update' }),
    })
  })

  it('still syncs when an existing template row is matched', async () => {
    existingTemplate = { id: 'newest' }

    const res = await POST()
    const body = await res.json()

    expect(body).toMatchObject({ success: true, updated: 1, errors: [] })
    expect(templateUpdates[0].id).toBe('newest')
  })
})
