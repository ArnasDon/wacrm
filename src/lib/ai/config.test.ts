import { describe, it, expect, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

// decrypt is identity in tests so we don't depend on real ciphertext.
vi.mock('@/lib/whatsapp/encryption', () => ({
  decrypt: (v: string) => `plain:${v}`,
}))

import { loadAiConfig, loadEmbeddingsConfig } from './config'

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
  base_url: null,
  model: 'gpt-x',
  api_key: 'enc-key',
  system_prompt: null,
  is_active: false,
  auto_reply_enabled: false,
  auto_reply_max_per_conversation: 3,
  handoff_agent_id: null,
  embeddings_api_key: null,
  embeddings_provider: 'openai',
  embeddings_model: 'text-embedding-3-small',
  embeddings_base_url: null,
  embeddings_dimensions: 1536,
  embeddings_index_provider: null,
  embeddings_index_model: null,
  embeddings_index_base_url: null,
  embeddings_indexed_at: null,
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
    expect(config!.embeddingsProvider).toBe('openai')
    expect(config!.embeddingsModel).toBe('text-embedding-3-small')
    expect(config!.embeddingsDimensions).toBe(1536)
  })

  it('returns null when there is no row', async () => {
    expect(
      await loadAiConfig(dbReturning(null), 'acct', { requireActive: false }),
    ).toBeNull()
  })

  it('maps base_url for openai_compatible configs and independent embeddings config', async () => {
    const config = await loadAiConfig(
      dbReturning({
        ...ROW,
        provider: 'openai_compatible',
        base_url: 'https://integrate.api.nvidia.com/v1',
        is_active: true,
        embeddings_api_key: 'enc-emb',
        embeddings_provider: 'nvidia',
        embeddings_model: 'nvidia/llama-3.2-nv-embedqa-1b-v2',
        embeddings_base_url: null,
        embeddings_index_provider: 'openai',
        embeddings_index_model: 'text-embedding-3-small',
      }),
      'acct',
    )
    expect(config).not.toBeNull()
    expect(config!.provider).toBe('openai_compatible')
    expect(config!.baseUrl).toBe('https://integrate.api.nvidia.com/v1')
    expect(config!.embeddingsApiKey).toBe('plain:enc-emb')
    expect(config!.embeddingsProvider).toBe('nvidia')
    expect(config!.embeddingsBaseUrl).toBe('https://integrate.api.nvidia.com/v1')
    expect(config!.embeddingsModel).toBe('nvidia/llama-3.2-nv-embedqa-1b-v2')
    expect(config!.embeddingsIndex).toEqual({
      provider: 'openai',
      model: 'text-embedding-3-small',
      baseUrl: null,
      indexedAt: null,
    })
  })
})

describe('loadEmbeddingsConfig', () => {
  it('loads independent embedding config even when chat assistant is inactive', async () => {
    const loaded = await loadEmbeddingsConfig(
      dbReturning({
        embeddings_api_key: 'enc-emb',
        embeddings_provider: 'openai_compatible',
        embeddings_model: 'custom/embed-1536',
        embeddings_base_url: 'https://embed.example.com/v1/',
        embeddings_dimensions: 1536,
        embeddings_send_dimensions: true,
        embeddings_index_provider: 'openai_compatible',
        embeddings_index_model: 'custom/embed-1536',
        embeddings_index_base_url: 'https://embed.example.com/v1',
        embeddings_indexed_at: '2026-01-01T00:00:00Z',
      }),
      'acct',
    )
    expect(loaded.corrupt).toBe(false)
    expect(loaded.config).toEqual({
      provider: 'openai_compatible',
      model: 'custom/embed-1536',
      baseUrl: 'https://embed.example.com/v1',
      apiKey: 'plain:enc-emb',
      dimensions: 1536,
      sendDimensions: true,
    })
    expect(loaded.index.provider).toBe('openai_compatible')
  })
})
