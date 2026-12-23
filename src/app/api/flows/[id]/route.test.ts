import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  flows: [] as Record<string, unknown>[],
  replaceFlowGraph: vi.fn(),
  updateFlowHeader: vi.fn(),
}))

vi.mock('@/lib/auth/account', () => ({
  getCurrentAccount: vi.fn(async () => ({ accountId: 'acct-1' })),
  requireRole: vi.fn(async () => ({ accountId: 'acct-1' })),
  toErrorResponse: vi.fn(() => Response.json({ error: 'auth failed' }, { status: 403 })),
}))

vi.mock('@/lib/db/repositories/flow.repo', () => ({
  getFlowById: vi.fn(async (accountId: string, id: string) =>
    h.flows.find((f) => f.id === id && f.account_id === accountId) ?? null,
  ),
  replaceFlowGraph: (...args: unknown[]) => h.replaceFlowGraph(...args),
  updateFlowHeader: (...args: unknown[]) => h.updateFlowHeader(...args),
  deleteFlow: vi.fn(async () => true),
}))

import { requireRole } from '@/lib/auth/account'
import { PUT } from './route'

const VALID_NODES = [
  { node_key: 'start', node_type: 'start', config: { next_node_key: 'bye' } },
  { node_key: 'bye', node_type: 'end', config: {} },
]

const DANGLING_NODES = [
  { node_key: 'start', node_type: 'start', config: { next_node_key: 'gone' } },
]

function seed(status: string) {
  h.flows = [
    {
      id: 'flow-1',
      account_id: 'acct-1',
      name: 'Welcome',
      status,
      trigger_type: 'keyword',
      trigger_config: { keywords: ['hi'] },
      entry_node_id: 'start',
      nodes: VALID_NODES.map((n) => ({ ...n, flow_id: 'flow-1' })),
    },
  ]
}

function put(body: unknown) {
  return PUT(
    new Request('http://localhost/api/flows/flow-1', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: 'flow-1' }) },
  )
}

beforeEach(() => {
  h.replaceFlowGraph.mockReset().mockImplementation(async (accountId: string, id: string) => ({
    flow: h.flows.find((f) => f.id === id && f.account_id === accountId) ?? null,
    cancelledRuns: 0,
  }))
  h.updateFlowHeader.mockReset().mockImplementation(
    async (accountId: string, id: string, patch: Record<string, unknown>) => {
      const flow = h.flows.find((f) => f.id === id && f.account_id === accountId)
      if (!flow) return null
      if (patch.name !== undefined) flow.name = patch.name
      if (patch.fallbackPolicy !== undefined) flow.fallback_policy = patch.fallbackPolicy
      return flow
    },
  )
})

describe('PUT /api/flows/[id]', () => {
  it('rejects an invalid graph on a live flow without touching nodes', async () => {
    seed('active')
    const res = await put({ entry_node_id: 'start', nodes: DANGLING_NODES })
    expect(res.status).toBe(422)
    const json = await res.json()
    expect(json.error).toMatch(/live/)
    expect(json.issues.some((i: { severity: string }) => i.severity === 'error')).toBe(true)
    expect(h.replaceFlowGraph).not.toHaveBeenCalled()
  })

  it('validates a header-only save on a live flow against the stored nodes', async () => {
    seed('active')
    const res = await put({ entry_node_id: 'missing' })
    expect(res.status).toBe(422)
  })

  it('replaces nodes atomically through replaceFlowGraph when the graph is valid', async () => {
    seed('active')
    const res = await put({ nodes: VALID_NODES })
    expect(res.status).toBe(200)
    expect(h.replaceFlowGraph).toHaveBeenCalledWith(
      'acct-1',
      'flow-1',
      VALID_NODES.map((n) => ({
        id: undefined,
        nodeKey: n.node_key,
        nodeType: n.node_type,
        config: n.config,
        positionX: 0,
        positionY: 0,
      })),
      {},
    )
  })

  it('swaps the entry node in the same atomic graph replacement as the nodes it points at', async () => {
    seed('active')
    const nodes = [
      { node_key: 'hello', node_type: 'start', config: { next_node_key: 'bye' } },
      { node_key: 'bye', node_type: 'end', config: {} },
    ]
    const res = await put({ name: ' Renamed ', entry_node_id: 'hello', nodes })
    expect(res.status).toBe(200)
    expect(h.replaceFlowGraph).toHaveBeenCalledTimes(1)
    expect(h.replaceFlowGraph).toHaveBeenCalledWith(
      'acct-1',
      'flow-1',
      nodes.map((n) => ({
        id: undefined,
        nodeKey: n.node_key,
        nodeType: n.node_type,
        config: n.config,
        positionX: 0,
        positionY: 0,
      })),
      { name: 'Renamed', entryNodeId: 'hello' },
    )
  })

  it('updates header-only saves directly without replacing nodes', async () => {
    seed('draft')
    const res = await put({ name: 'Renamed' })
    expect(res.status).toBe(200)
    expect(h.replaceFlowGraph).not.toHaveBeenCalled()
    expect(h.flows[0]).toMatchObject({ name: 'Renamed' })
  })

  it('does not update a flow that belongs to another account', async () => {
    seed('draft')
    vi.mocked(requireRole).mockResolvedValueOnce({ accountId: 'acct-2' } as never)
    const res = await put({ name: 'Hijacked' })
    expect(res.status).toBe(404)
    expect(h.flows[0]).toMatchObject({ name: 'Welcome' })
  })

  it('lets a draft save an incomplete graph', async () => {
    seed('draft')
    const res = await put({ nodes: DANGLING_NODES })
    expect(res.status).toBe(200)
    expect(h.replaceFlowGraph).toHaveBeenCalledTimes(1)
  })

  it.each([99999999, 0, -1, '24'])('rejects on_timeout_hours %s before saving', async (hours) => {
    seed('draft')
    const res = await put({ fallback_policy: { on_timeout_hours: hours } })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toMatch(/on_timeout_hours/)
    expect(h.flows[0]).not.toHaveProperty('fallback_policy')
  })

  it('saves a bounded on_timeout_hours', async () => {
    seed('draft')
    const res = await put({ fallback_policy: { on_timeout_hours: 48 } })
    expect(res.status).toBe(200)
    expect(h.flows[0]).toMatchObject({ fallback_policy: { on_timeout_hours: 48 } })
  })
})
