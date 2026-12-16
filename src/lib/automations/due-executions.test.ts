import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  rpc: vi.fn(),
  oldQuery: vi.fn(),
}))

vi.mock('./admin-client', () => ({
  supabaseAdmin: () => ({
    rpc: h.rpc,
    from: (table: string) => {
      const query = {
        select: () => query,
        eq: () => query,
        lte: () => query,
        order: () => query,
        limit: (count: number) => h.oldQuery(table, count),
      }
      return query
    },
  }),
}))

import { loadDueExecutions } from './due-executions'

const NOW = '2026-01-01T00:00:00.000Z'

beforeEach(() => {
  h.rpc.mockReset()
  h.oldQuery.mockReset().mockResolvedValue({ data: [{ id: 'old' }], error: null })
})

describe('loadDueExecutions', () => {
  it('takes the runs the database picked in turn between accounts', async () => {
    h.rpc.mockResolvedValue({ data: [{ id: 'fair' }], error: null })

    expect((await loadDueExecutions(NOW)).data).toEqual([{ id: 'fair' }])
    expect(h.oldQuery).not.toHaveBeenCalled()
  })

  it.each(['PGRST202', '42883'])(
    'uses the previous query while the database function is missing (%s)',
    async (code) => {
      h.rpc.mockResolvedValue({ data: null, error: { code, message: 'not found' } })

      expect((await loadDueExecutions(NOW)).data).toEqual([{ id: 'old' }])
      expect(h.oldQuery).toHaveBeenCalledWith('automation_pending_executions', 50)
    },
  )

  it('reports any other database error', async () => {
    h.rpc.mockResolvedValue({ data: null, error: { code: '57014', message: 'timeout' } })

    expect((await loadDueExecutions(NOW)).error?.code).toBe('57014')
    expect(h.oldQuery).not.toHaveBeenCalled()
  })
})
