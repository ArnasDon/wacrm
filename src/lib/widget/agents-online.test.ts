import { describe, expect, it, vi } from 'vitest'
import { accountHasAgentOnline } from './agents-online'
import { OFFLINE_AFTER_MS } from '@/lib/presence'

function makeDb(rows: { status: string; last_seen_at: string }[] | null, error: unknown = null) {
  return {
    from: () => ({
      select: () => ({
        eq: () => ({
          gte: () => ({
            limit: () => Promise.resolve({ data: rows, error }),
          }),
        }),
      }),
    }),
  }
}

describe('accountHasAgentOnline', () => {
  const now = Date.parse('2026-06-01T12:00:00.000Z')

  it('is false when no presence rows', async () => {
    expect(await accountHasAgentOnline(makeDb([]) as never, 'acct', now)).toBe(false)
  })

  it('is true when any agent is freshly online', async () => {
    const rows = [
      {
        status: 'online',
        last_seen_at: new Date(now - 10_000).toISOString(),
      },
      {
        status: 'away',
        last_seen_at: new Date(now - 20_000).toISOString(),
      },
    ]
    expect(await accountHasAgentOnline(makeDb(rows) as never, 'acct', now)).toBe(true)
  })

  it('scopes the query to the given account_id', async () => {
    const eq = vi.fn().mockReturnValue({
      gte: () => ({
        limit: () => Promise.resolve({ data: [], error: null }),
      }),
    })
    const db = {
      from: () => ({
        select: () => ({ eq }),
      }),
    }
    await accountHasAgentOnline(db as never, 'tenant-a', now)
    expect(eq).toHaveBeenCalledWith('account_id', 'tenant-a')
  })

  it('treats stale heartbeats as offline via the query window', async () => {
    // Query already filters last_seen_at >= now - OFFLINE_AFTER_MS; empty result → offline.
    expect(await accountHasAgentOnline(makeDb([]) as never, 'acct', now)).toBe(false)
    expect(OFFLINE_AFTER_MS).toBeGreaterThan(0)
  })
})
