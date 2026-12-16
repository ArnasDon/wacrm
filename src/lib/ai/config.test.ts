import { describe, it, expect, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

// decrypt is identity in tests so we don't depend on real ciphertext.
vi.mock('@/lib/whatsapp/encryption', () => ({
  decrypt: (v: string) => `plain:${v}`,
}))

import { loadAiConfig } from './config'
import { DEFAULT_AI_ACCOUNT_SETTINGS } from './settings'

function dbReturning(row: Record<string, unknown> | null): SupabaseClient {
  const chain = {
    from: () => chain,
    select: () => chain,
    eq: () => chain,
    maybeSingle: () => Promise.resolve({ data: row, error: null }),
  }
  return chain as unknown as SupabaseClient
}

const ROW = {
  provider: 'openai',
  model: 'gpt-x',
  api_key: 'enc-key',
  system_prompt: null,
  is_active: false,
  auto_reply_enabled: false,
  auto_reply_max_per_conversation: 3,
  embeddings_api_key: null,
}

describe('loadAiConfig requireActive', () => {
  it('returns null for an inactive config by default', async () => {
    expect(await loadAiConfig(dbReturning(ROW), 'acct')).toBeNull()
  })

  it('returns the config when requireActive is false (Playground path)', async () => {
    const config = await loadAiConfig(dbReturning(ROW), 'acct', {
      requireActive: false,
    })
    expect(config).not.toBeNull()
    expect(config!.provider).toBe('openai')
    expect(config!.apiKey).toBe('plain:enc-key')
  })

  it('returns null when there is no row', async () => {
    expect(
      await loadAiConfig(dbReturning(null), 'acct', { requireActive: false }),
    ).toBeNull()
  })

  it('returns the default attachment and scheduling settings', async () => {
    const config = await loadAiConfig(dbReturning({ ...ROW, is_active: true }), 'acct')
    expect(config).toMatchObject({ ...DEFAULT_AI_ACCOUNT_SETTINGS, autoReplyMaxPerConversation: ROW.auto_reply_max_per_conversation })
  })

  it('loads the account settings and normalizes the SQL time of day', async () => {
    const config = await loadAiConfig(dbReturning({
      ...ROW,
      is_active: true,
      auto_reply_max_per_conversation: 50,
      context_messages: 85,
      reply_read_images: false,
      reply_read_pdfs: true,
      summary_read_images: true,
      summary_read_pdfs: false,
      summary_on_close: true,
      summary_daily_enabled: true,
      summary_daily_time: '21:45:00',
      summary_time_zone: 'America/Santiago',
    }), 'acct')
    expect(config).toMatchObject({
      autoReplyMaxPerConversation: 50,
      contextMessages: 85,
      replyReadImages: false,
      replyReadPdfs: true,
      summaryReadImages: true,
      summaryReadPdfs: false,
      summaryOnClose: true,
      summaryDailyEnabled: true,
      summaryDailyTime: '21:45',
      summaryTimeZone: 'America/Santiago',
    })
  })
})
