import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  flows: [] as Record<string, unknown>[],
  runs: [] as Record<string, unknown>[],
}))

vi.mock('@/lib/auth/account', () => ({
  requireRole: vi.fn(async () => ({ accountId: 'acct-1' })),
  toErrorResponse: vi.fn(() => Response.json({ error: 'auth failed' }, { status: 403 })),
}))

vi.mock('@/lib/db/repositories/flow.repo', () => ({
  getFlowById: vi.fn(async (accountId: string, id: string) =>
    h.flows.find((f) => f.id === id && f.account_id === accountId) ?? null,
  ),
  updateFlowStatus: vi.fn(async (accountId: string, id: string, status: string) => {
    const flow = h.flows.find((f) => f.id === id && f.account_id === accountId)
    if (!flow) return null
    flow.status = status
    if (status !== 'active') {
      for (const r of h.runs) {
        if (r.flow_id === id && r.account_id === accountId && r.status === 'active') {
          r.status = 'cancelled'
          r.end_reason = `flow_${status}`
        }
      }
    }
    return flow
  }),
}))

import { requireRole } from '@/lib/auth/account'
import { POST } from './route'

function setStatus(status: string) {
  return POST(
    new Request('http://localhost/api/flows/flow-1/activate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status }),
    }),
    { params: Promise.resolve({ id: 'flow-1' }) },
  )
}

beforeEach(() => {
  h.flows = [{ id: 'flow-1', account_id: 'acct-1', status: 'active', nodes: [] }]
  h.runs = [
    { id: 'run-live', flow_id: 'flow-1', account_id: 'acct-1', status: 'active' },
    { id: 'run-done', flow_id: 'flow-1', account_id: 'acct-1', status: 'completed', end_reason: 'end_node' },
    { id: 'run-other', flow_id: 'flow-2', account_id: 'acct-1', status: 'active' },
  ]
})

function runById(id: string) {
  return h.runs.find((r) => r.id === id)
}

describe('POST /api/flows/[id]/activate', () => {
  it.each(['archived', 'draft'])('ends the active runs when the flow is set to %s', async (status) => {
    const res = await setStatus(status)
    expect(res.status).toBe(200)
    expect(runById('run-live')).toMatchObject({ status: 'cancelled', end_reason: `flow_${status}` })
    expect(runById('run-done')).toMatchObject({ status: 'completed', end_reason: 'end_node' })
    expect(runById('run-other')).toMatchObject({ status: 'active' })
  })

  it("leaves another account's flow and runs untouched", async () => {
    vi.mocked(requireRole).mockResolvedValueOnce({ accountId: 'acct-2' } as never)
    await setStatus('archived')
    expect(h.flows[0]).toMatchObject({ status: 'active' })
    expect(runById('run-live')).toMatchObject({ status: 'active' })
  })
})
