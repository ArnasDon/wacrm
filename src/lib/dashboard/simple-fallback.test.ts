import { describe, expect, it } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { loadLegacySimpleDashboard } from './simple-fallback'

function fixture(handoffError = false) {
  const filters: [string, string, unknown][] = []
  const db = {
    from(table: string) {
      let head = false
      const query = {
        select(_columns: string, options?: { head?: boolean }) { head = !!options?.head; return query },
        eq(column: string, value: unknown) { filters.push([table, column, value]); return query },
        neq() { return query }, not() { return query }, is() { return query },
        gte() { return query }, lt() { return query }, order() { return query },
        range(from: number) {
          const rows = table === 'conversations'
            ? [{ last_inbound_at: '2026-12-26T09:00:00Z', last_reply_at: null },
               { last_inbound_at: '2026-12-26T08:00:00Z', last_reply_at: '2026-12-26T10:00:00Z' }]
            : [{ created_at: '2026-12-26T09:00:00Z', sender_type: 'customer', ai_generated: false, status: 'delivered' },
               { created_at: '2026-12-26T10:00:00Z', sender_type: 'bot', ai_generated: true, status: 'delivered' },
               { created_at: '2026-12-26T11:00:00Z', sender_type: 'bot', ai_generated: true, status: 'failed' }]
          return Promise.resolve({ data: from ? [] : rows, error: null })
        },
        then(resolve: (value: unknown) => unknown) {
          return Promise.resolve({ count: head ? 2 : null, error: handoffError ? { code: '42703' } : null }).then(resolve)
        },
      }
      return query
    },
  }
  return { db: db as unknown as SupabaseClient, filters }
}

describe('legacy simple dashboard', () => {
  it('calculates UTC totals, waiting and customer hours with account filters', async () => {
    const { db, filters } = fixture()
    const data = await loadLegacySimpleDashboard(db, 'account-a', new Date('2026-12-26T12:00:00Z'))
    expect(data).toMatchObject({ waiting: 1, handoffs: 2, todayMessages: 2, todayBot: 1, timezone: 'UTC' })
    expect(data.days).toHaveLength(7)
    expect(data.hours[9]).toBe(1)
    expect(filters).toContainEqual(['conversations', 'account_id', 'account-a'])
    expect(filters).toContainEqual(['messages', 'conversations.account_id', 'account-a'])
  })
  it('does not report zero handoffs when the handoff schema is unavailable', async () => {
    const { db } = fixture(true)
    expect((await loadLegacySimpleDashboard(db, 'account-a', new Date('2026-12-26T12:00:00Z'))).handoffs).toBeNull()
  })
})
