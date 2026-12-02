import { expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { loadInsights } from './load'

it('uses exact metrics and keeps an old stalled deal outside the recent sample', async () => {
  const oldestDeal = {
    id: 'old', title: 'Negócio antigo', status: 'open', value: 100, currency: 'BRL',
    updated_at: '2026-10-23T12:00:00.000Z',
  }
  const metrics = {
    awaitingReply: 1001,
    stalledCount: 1,
    stats: {
      won: 0, wonValue: 0, lost: 0, winRate: null, avgDaysToWin: null, openDeals: 1001,
      openValue: 1100, bottleneck: null, lostAt: [], currency: 'BRL',
    },
  }
  const filterStalled = vi.fn()
  const orderStalled = vi.fn()
  const from = (table: string) => {
    let stalled = false
    const query = {
      select: () => query,
      eq: () => query,
      or: () => query,
      gte: () => query,
      lte: (column: string, value: string) => {
        stalled = true
        filterStalled(column, value)
        return query
      },
      order: (column: string, options: unknown) => {
        if (stalled) orderStalled(column, options)
        return query
      },
      limit: (limit: number) => Promise.resolve({
        data: table !== 'deals' ? [] : stalled ? [oldestDeal] : Array.from({ length: limit }, (_, index) => ({
          ...oldestDeal, id: `recent-${index}`, value: 1, updated_at: '2026-12-01T12:00:00.000Z',
        })),
        error: null,
      }),
      then: (resolve: (value: { data: unknown[]; error: null }) => unknown) =>
        resolve({ data: [], error: null }),
    }
    return query
  }
  const rpc = vi.fn().mockResolvedValue({ data: metrics, error: null })
  const db = { from, rpc } as unknown as SupabaseClient

  const result = await loadInsights(db, 'account', new Date('2026-12-02T12:00:00.000Z'))

  expect(rpc).toHaveBeenCalledWith('aglabs_sales_metrics', {
    p_account_id: 'account',
    p_window_start: '2026-09-03T12:00:00.000Z',
    p_stalled_before: '2026-11-29T12:00:00.000Z',
  })
  expect(filterStalled).toHaveBeenCalledExactlyOnceWith('updated_at', '2026-11-29T12:00:00.000Z')
  expect(orderStalled.mock.calls.map(([column]) => column)).toEqual(['value', 'updated_at', 'id'])
  expect(result.stats).toMatchObject({ openDeals: 1001, openValue: 1100 })
  expect(result.awaitingReply).toBe(1001)
  expect(result.stalled).toMatchObject([{ dealId: 'old', idleDays: 40 }])
})
