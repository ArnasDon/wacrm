import { describe, expect, it, vi } from 'vitest'
const h = vi.hoisted(() => ({ push: vi.fn() }))
vi.mock('./push', () => ({ sendPush: h.push }))
import { processHandoffJob } from './notifications'
describe('handoff delivery membership', () => {
  it('skips a member removed before delivery', async () => {
    const updates: unknown[] = []
    const db = {
      from(table: string) {
        let single = false
        const q = {
          select: () => q, eq: () => q, in: () => q,
          maybeSingle: async () => table === 'profiles' ? { data: null } :
            { data: { id: 'job', account_id: 'account', kind: 'handoff', conversation_ids: ['chat'] } },
          upsert: async () => ({ error: null }),
          update: (v: unknown) => { updates.push(v); return q },
          then(resolve: (v: unknown) => unknown) {
            if (table === 'profiles') return Promise.resolve({ data: [{ user_id: 'removed', email: 'x' }] }).then(resolve)
            if (table === 'handoff_deliveries') return Promise.resolve({ data: [{ user_id: 'removed', status: 'pending' }], count: 0 }).then(resolve)
            return Promise.resolve({ data: [], error: null }).then(resolve)
          },
        }
        void single
        return q
      },
      rpc: async () => ({ data: true }),
    }
    await processHandoffJob(db as never, 'job')
    expect(h.push).not.toHaveBeenCalled()
    expect(updates).toContainEqual(expect.objectContaining({ status: 'skipped' }))
  })
})
