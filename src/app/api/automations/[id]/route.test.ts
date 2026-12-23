import { describe, it, expect, vi, beforeEach } from 'vitest'

// Regression coverage for GHSA-xvrq-88hg-44q6 (strict accountId tenancy).
const h = vi.hoisted(() => ({
  row: {
    id: 'auto-1',
    account_id: 'acc-old',
    user_id: 'user-removed',
    name: 'Old account automation',
    description: null as string | null,
    is_active: false,
    trigger_type: 'keyword_match',
    trigger_config: { keywords: ['hi'] },
    steps: [] as unknown[],
    execution_count: 0,
    last_executed_at: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
  callerAccountId: 'acc-new',
  callerUserId: 'user-removed',
  writes: [] as Array<{ op: string; accountId: string; id?: string }>,
}))

vi.mock('next/server', () => ({
  NextResponse: {
    json: (body: unknown, init?: { status?: number }) => ({
      body,
      status: init?.status ?? 200,
    }),
  },
}))

vi.mock('@/lib/auth/account', () => ({
  getCurrentAccount: async () => ({
    accountId: h.callerAccountId,
    userId: h.callerUserId,
    role: 'owner',
  }),
  requireRole: async () => ({
    accountId: h.callerAccountId,
    userId: h.callerUserId,
    role: 'owner',
  }),
  toErrorResponse: (err: unknown) => ({
    body: { error: err instanceof Error ? err.message : 'error' },
    status: 403,
  }),
}))

vi.mock('@/lib/db/repositories/automation.repo', () => ({
  getAutomationById: vi.fn(async (accountId: string, id: string) =>
    accountId === h.row.account_id && id === h.row.id ? h.row : null,
  ),
  updateAutomation: vi.fn(async (accountId: string, id: string) => {
    if (accountId !== h.row.account_id || id !== h.row.id) return null
    h.writes.push({ op: 'update', accountId, id })
    return h.row
  }),
  deleteAutomation: vi.fn(async (accountId: string, id: string) => {
    if (accountId !== h.row.account_id || id !== h.row.id) return false
    h.writes.push({ op: 'delete', accountId, id })
    return true
  }),
  createAutomation: vi.fn(async (accountId: string, userId: string, input: Record<string, unknown>) => {
    h.writes.push({ op: 'create', accountId })
    return { ...h.row, id: 'auto-copy', account_id: accountId, user_id: userId, name: input.name }
  }),
}))

import { GET, PATCH, DELETE } from './route'
import { POST as DUPLICATE } from './duplicate/route'

const params = Promise.resolve({ id: 'auto-1' })

beforeEach(() => {
  h.writes = []
  h.callerAccountId = 'acc-new'
})

describe('automations/[id] tenancy (GHSA-xvrq-88hg-44q6)', () => {
  it('refuses a removed member who still matches user_id', async () => {
    const get = (await GET(new Request('http://t/'), { params })) as unknown as { status: number }
    expect(get.status).toBe(404)

    const patch = (await PATCH(
      new Request('http://t/', { method: 'PATCH', body: JSON.stringify({ name: 'pwned' }) }),
      { params },
    )) as unknown as { status: number }
    expect(patch.status).toBe(404)

    const del = (await DELETE(new Request('http://t/'), { params })) as unknown as { status: number }
    expect(del.status).toBe(404)

    const dup = (await DUPLICATE(new Request('http://t/', { method: 'POST' }), { params })) as unknown as {
      status: number
    }
    expect(dup.status).toBe(404)

    expect(h.writes).toEqual([])
  })

  it('still serves a member of the automation own account', async () => {
    h.callerAccountId = 'acc-old'

    const get = (await GET(new Request('http://t/'), { params })) as unknown as {
      status: number
      body: { automation: { id: string } }
    }
    expect(get.status).toBe(200)
    expect(get.body.automation.id).toBe('auto-1')

    const patch = (await PATCH(
      new Request('http://t/', { method: 'PATCH', body: JSON.stringify({ name: 'renamed' }) }),
      { params },
    )) as unknown as { status: number }
    expect(patch.status).toBe(200)

    const dup = (await DUPLICATE(new Request('http://t/', { method: 'POST' }), { params })) as unknown as {
      status: number
    }
    expect(dup.status).toBe(201)
  })

  it('deletes exactly the caller account row', async () => {
    h.callerAccountId = 'acc-old'
    const del = (await DELETE(new Request('http://t/'), { params })) as unknown as {
      status: number
      body: unknown
    }
    expect(del.status).toBe(200)
    expect(del.body).toEqual({ ok: true })
    expect(h.writes).toEqual([{ op: 'delete', accountId: 'acc-old', id: 'auto-1' }])
  })

  it('clones into the caller account, never the row stored account', async () => {
    h.callerAccountId = 'acc-old'
    await DUPLICATE(new Request('http://t/', { method: 'POST' }), { params })
    expect(h.writes).toEqual([{ op: 'create', accountId: 'acc-old' }])
  })
})
