import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Write = {
  kind: 'insert' | 'update'
  accountId: string
  userId?: string
  id?: string
  data: Record<string, unknown>
}

const writes: Write[] = []
let existingTemplate: Record<string, unknown> | null = null

vi.mock('next/headers', () => ({
  headers: vi.fn(async () => new Headers()),
  cookies: vi.fn(async () => ({ getAll: () => [], set: () => {} })),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({})),
}))

vi.mock('@/lib/auth/auth', () => ({
  getSessionFromHeaders: vi.fn(async () => ({
    user: { id: 'user-1', email: 'a@test.com', name: 'Admin', emailVerified: true },
    sessionId: 's-1',
  })),
}))

vi.mock('@/lib/db/repositories/account.repo', () => ({
  getAccountContextByUserId: vi.fn(async () => ({
    userId: 'user-1',
    accountId: 'acct-1',
    role: 'admin',
    account: { id: 'acct-1', name: 'Acme' },
  })),
  ensurePersonalAccountForUser: vi.fn(async () => ({})),
  resolveUserAccountId: vi.fn(async () => 'acct-1'),
}))

vi.mock('@/lib/db/repositories/whatsapp.repo', () => ({
  getWhatsappConfig: vi.fn(async () => ({ waba_id: 'waba-1', access_token: 'enc' })),
  findMessageTemplateByNameLanguage: vi.fn(async () => existingTemplate),
  updateMessageTemplate: vi.fn(async (accountId: string, id: string, data: Record<string, unknown>) => {
    writes.push({ kind: 'update', accountId, id, data })
    return { id, ...data }
  }),
  createMessageTemplate: vi.fn(async (accountId: string, userId: string, data: Record<string, unknown>) => {
    writes.push({ kind: 'insert', accountId, userId, data })
    return { id: 'tpl-1', ...data }
  }),
}))

const submitMessageTemplate = vi.fn()

vi.mock('@/lib/whatsapp/meta-api', () => ({
  submitMessageTemplate: (...args: unknown[]) => submitMessageTemplate(...args),
}))

vi.mock('@/lib/whatsapp/encryption', () => ({
  decrypt: vi.fn(() => 'token'),
}))

import { POST } from './route'
import { __resetRateLimitForTests } from '@/lib/rate-limit'

function submit() {
  return POST(
    new Request('http://localhost/api/whatsapp/templates/submit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'order_update',
        category: 'Utility',
        language: 'en_US',
        body_text: 'Your order shipped.',
      }),
    }),
  )
}

beforeEach(() => {
  __resetRateLimitForTests()
  writes.length = 0
  existingTemplate = null
  submitMessageTemplate.mockReset()
  vi.stubEnv('WHATSAPP_TEMPLATES_DRY_RUN', 'true')
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('POST /api/whatsapp/templates/submit', () => {
  it('inserts a new template with the caller as author', async () => {
    const res = await submit()

    expect(res.status).toBe(200)
    expect(writes).toHaveLength(1)
    expect(writes[0].kind).toBe('insert')
    expect(writes[0].accountId).toBe('acct-1')
    expect(writes[0].userId).toBe('user-1')
    expect(writes[0].data).toMatchObject({ name: 'order_update', language: 'en_US' })
  })

  it('refuses to create a template whose name and language already exist linked to Meta', async () => {
    vi.stubEnv('WHATSAPP_TEMPLATES_DRY_RUN', 'false')
    existingTemplate = { id: 'tpl-teammate', status: 'APPROVED', meta_template_id: 'meta-9' }

    const res = await submit()

    expect(res.status).toBe(409)
    const body = await res.json()
    expect(body.error).toContain('order_update')
    expect(submitMessageTemplate).not.toHaveBeenCalled()
    expect(writes).toHaveLength(0)
  })

  it('refuses a create over a non-draft row even without a Meta id', async () => {
    existingTemplate = { id: 'tpl-2', status: 'PENDING', meta_template_id: null }

    const res = await submit()

    expect(res.status).toBe(409)
    expect(writes).toHaveLength(0)
  })

  it('re-submits an unsubmitted draft in place without rewriting its author', async () => {
    existingTemplate = { id: 'tpl-draft', status: 'DRAFT', meta_template_id: null }

    const res = await submit()

    expect(res.status).toBe(200)
    expect(writes).toHaveLength(1)
    expect(writes[0]).toMatchObject({
      kind: 'update',
      accountId: 'acct-1',
      id: 'tpl-draft',
    })
    expect(writes[0].data).not.toHaveProperty('userId')
    expect(writes[0].data).toMatchObject({ status: 'PENDING' })
  })

  it('records a Meta rejection on the existing draft', async () => {
    vi.stubEnv('WHATSAPP_TEMPLATES_DRY_RUN', 'false')
    existingTemplate = { id: 'tpl-draft', status: 'DRAFT', meta_template_id: null }
    submitMessageTemplate.mockRejectedValue(new Error('Meta said no'))

    const res = await submit()

    expect(res.status).toBe(502)
    expect(writes).toHaveLength(1)
    expect(writes[0].kind).toBe('update')
    expect(writes[0].data).toMatchObject({
      status: 'DRAFT',
      metaTemplateId: null,
      submissionError: 'Meta said no',
    })
  })

  it('records a Meta rejection of a brand-new template as an inserted draft', async () => {
    vi.stubEnv('WHATSAPP_TEMPLATES_DRY_RUN', 'false')
    submitMessageTemplate.mockRejectedValue(new Error('Meta said no'))

    const res = await submit()

    expect(res.status).toBe(502)
    expect(writes).toHaveLength(1)
    expect(writes[0].kind).toBe('insert')
    expect(writes[0].userId).toBe('user-1')
    expect(writes[0].data).toMatchObject({ status: 'DRAFT' })
  })
})
