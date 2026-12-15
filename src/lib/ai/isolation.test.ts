import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { buildConversationContext } from './context'

describe('conversation tenancy isolation', () => {
  it('refuses history when conversation_id is not in the account', async () => {
    const maybeSingle = vi.fn().mockResolvedValue({ data: null, error: null })
    const chain: Record<string, unknown> = {}
    chain.from = () => chain
    chain.select = () => chain
    chain.eq = () => chain
    chain.order = () => chain
    chain.limit = () => Promise.resolve({ data: [], error: null })
    chain.maybeSingle = maybeSingle

    await expect(
      buildConversationContext(
        chain as unknown as SupabaseClient,
        'foreign-conv',
        20,
        'acct-A',
      ),
    ).rejects.toThrow()

    // Ownership check must run (maybeSingle on conversations).
    expect(maybeSingle).toHaveBeenCalled()
  })
})
