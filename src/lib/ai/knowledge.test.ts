import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const h = vi.hoisted(() => ({ embedTexts: vi.fn() }))
vi.mock('./embeddings', () => ({
  embedTexts: h.embedTexts,
  toVectorLiteral: (v: number[]) => `[${v.join(',')}]`,
}))

import {
  retrieveKnowledge,
  ingestDocument,
  isEmbeddingSpaceMismatch,
  mergeHybridKnowledgeResults,
  getKnowledgeIndexStatus,
} from './knowledge'
import { EMBEDDING_DIMENSIONS, type EmbeddingConfig } from './types'

interface FakeState {
  semantic: { id: string; content: string }[]
  fts: { id: string; content: string }[]
  chunkCount: number
  embeddedCount: number
  matchingCount: number
  rpcCalls: { name: string; args: Record<string, unknown> }[]
  inserted: Record<string, unknown>[] | null
  deletedFor: string | null
  configUpdated: Record<string, unknown> | null
  semanticThrows: boolean
}

function makeDb() {
  const state: FakeState = {
    semantic: [],
    fts: [],
    chunkCount: 5,
    embeddedCount: 5,
    matchingCount: 5,
    rpcCalls: [],
    inserted: null,
    deletedFor: null,
    configUpdated: null,
    semanticThrows: false,
  }
  const db = {
    rpc: (name: string, args: Record<string, unknown>) => {
      state.rpcCalls.push({ name, args })
      if (name === 'match_ai_knowledge_semantic') {
        if (state.semanticThrows) {
          return Promise.reject(new Error('semantic RPC failed'))
        }
        return Promise.resolve({ data: state.semantic, error: null })
      }
      if (name === 'match_ai_knowledge_fts') {
        return Promise.resolve({ data: state.fts, error: null })
      }
      return Promise.resolve({ data: null, error: null })
    },
    from: (table: string) => {
      if (table === 'ai_configs') {
        return {
          update: (payload: Record<string, unknown>) => {
            state.configUpdated = payload
            return { eq: () => Promise.resolve({ error: null }) }
          },
        }
      }
      return {
        select: () => {
          let filterNotNull = false
          let filterProvider = false
          const q = {
            eq: (col: string) => {
              if (col === 'embedding_provider') filterProvider = true
              return q
            },
            not: () => {
              filterNotNull = true
              return q
            },
            then: (resolve: (v: { count: number; error: null }) => unknown) => {
              const count = filterProvider
                ? state.matchingCount
                : filterNotNull
                  ? state.embeddedCount
                  : state.chunkCount
              return resolve({ count, error: null })
            },
          }
          return q
        },
        delete: () => ({
          eq: (_col: string, val: string) => {
            state.deletedFor = val
            return Promise.resolve({ error: null })
          },
        }),
        insert: (rows: Record<string, unknown>[]) => {
          state.inserted = rows
          return Promise.resolve({ error: null })
        },
      }
    },
  }
  return { db: db as unknown as SupabaseClient, state }
}

const OPENAI_CFG: EmbeddingConfig = {
  provider: 'openai',
  model: 'text-embedding-3-small',
  baseUrl: null,
  apiKey: 'sk-x',
  dimensions: EMBEDDING_DIMENSIONS,
}

const NVIDIA_CFG: EmbeddingConfig = {
  provider: 'nvidia',
  model: 'nvidia/llama-3.2-nv-embedqa-1b-v2',
  baseUrl: 'https://integrate.api.nvidia.com/v1',
  apiKey: 'nvapi-x',
  dimensions: EMBEDDING_DIMENSIONS,
}

beforeEach(() => {
  h.embedTexts.mockReset()
  h.embedTexts.mockImplementation(
    async (_cfg: EmbeddingConfig, inputs: string[]) =>
      inputs.map((_, i) => [i, i]),
  )
})

describe('isEmbeddingSpaceMismatch & getKnowledgeIndexStatus', () => {
  it('returns false when no active index metadata exists yet', () => {
    expect(
      isEmbeddingSpaceMismatch(NVIDIA_CFG, {
        provider: null,
        model: null,
        baseUrl: null,
        indexedAt: null,
      }),
    ).toBe(false)
  })

  it('detects provider, model, or baseUrl mismatch', () => {
    expect(
      isEmbeddingSpaceMismatch(NVIDIA_CFG, {
        provider: 'openai',
        model: 'text-embedding-3-small',
        baseUrl: null,
        indexedAt: '2026-01-01T00:00:00Z',
      }),
    ).toBe(true)

    expect(
      isEmbeddingSpaceMismatch(NVIDIA_CFG, {
        provider: 'nvidia',
        model: 'nvidia/llama-3.2-nv-embedqa-1b-v2',
        baseUrl: null,
        indexedAt: '2026-01-01T00:00:00Z',
      }),
    ).toBe(false)
  })

  it('reports mismatch and reindexRequired from chunk stats', async () => {
    const { db, state } = makeDb()
    state.chunkCount = 4
    state.embeddedCount = 4
    state.matchingCount = 0
    const status = await getKnowledgeIndexStatus(db, 'acct', NVIDIA_CFG, {
      provider: 'openai',
      model: 'text-embedding-3-small',
      baseUrl: null,
      indexedAt: '2026-01-01T00:00:00Z',
    })
    expect(status.mismatch).toBe(true)
    expect(status.reindexRequired).toBe(true)
    expect(status.reason).toBe('model_changed')
  })
})

describe('mergeHybridKnowledgeResults', () => {
  it('combines, deduplicates, and promotes chunks matched by both semantic and FTS', () => {
    const out = mergeHybridKnowledgeResults(
      [
        { id: 's1', content: 'Semantic 1' },
        { id: 'both', content: 'Both match' },
      ],
      [
        { id: 'f1', content: 'FTS 1' },
        { id: 'both', content: 'Both match' },
      ],
      3,
    )
    expect(out[0]).toBe('Both match')
    expect(out).toHaveLength(3)
    expect(new Set(out).size).toBe(3)
  })
})

describe('retrieveKnowledge', () => {
  it('returns [] for an empty query without touching the DB', async () => {
    const { db, state } = makeDb()
    expect(
      await retrieveKnowledge(db, 'acct', { embeddingConfig: null }, '  '),
    ).toEqual([])
    expect(state.rpcCalls).toEqual([])
  })

  it('short-circuits (no embed, no RPC) when the KB is empty', async () => {
    const { db, state } = makeDb()
    state.chunkCount = 0
    const out = await retrieveKnowledge(
      db,
      'acct',
      { embeddingConfig: OPENAI_CFG },
      'q',
    )
    expect(out).toEqual([])
    expect(h.embedTexts).not.toHaveBeenCalled()
    expect(state.rpcCalls).toEqual([])
  })

  it('uses lexical FTS only when there is no embeddings key', async () => {
    const { db, state } = makeDb()
    state.fts = [{ id: 'f1', content: 'F1' }]
    const out = await retrieveKnowledge(
      db,
      'acct',
      { embeddingConfig: null },
      'q',
    )
    expect(out).toEqual(['F1'])
    expect(state.rpcCalls.map((c) => c.name)).toEqual(['match_ai_knowledge_fts'])
    expect(h.embedTexts).not.toHaveBeenCalled()
  })

  it('passes inputType=query and combines semantic + FTS via hybrid retrieval', async () => {
    const { db, state } = makeDb()
    state.semantic = [
      { id: 's1', content: 'S1' },
      { id: 's2', content: 'S2' },
    ]
    state.fts = [
      { id: 's2', content: 'S2' },
      { id: 'f1', content: 'F1' },
    ]
    const out = await retrieveKnowledge(
      db,
      'acct',
      {
        embeddingConfig: NVIDIA_CFG,
        index: {
          provider: 'nvidia',
          model: 'nvidia/llama-3.2-nv-embedqa-1b-v2',
          baseUrl: 'https://integrate.api.nvidia.com/v1',
          indexedAt: '2026-01-01T00:00:00Z',
        },
      },
      'shipping policy',
      3,
    )

    expect(out[0]).toBe('S2')
    expect(out).toEqual(['S2', 'S1', 'F1'])
    expect(h.embedTexts).toHaveBeenCalledWith(NVIDIA_CFG, ['shipping policy'], {
      inputType: 'query',
    })
    expect(state.rpcCalls.map((c) => c.name)).toEqual([
      'match_ai_knowledge_semantic',
      'match_ai_knowledge_fts',
    ])
    expect(state.rpcCalls[0].args).toMatchObject({
      p_provider: 'nvidia',
      p_model: 'nvidia/llama-3.2-nv-embedqa-1b-v2',
    })
  })

  it('skips semantic retrieval and falls back to FTS when index model mismatches config', async () => {
    const { db, state } = makeDb()
    state.fts = [{ id: 'f1', content: 'F1' }]
    const out = await retrieveKnowledge(
      db,
      'acct',
      {
        embeddingConfig: NVIDIA_CFG,
        index: {
          provider: 'openai',
          model: 'text-embedding-3-small',
          baseUrl: null,
          indexedAt: '2026-01-01T00:00:00Z',
        },
      },
      'q',
    )
    expect(out).toEqual(['F1'])
    expect(h.embedTexts).not.toHaveBeenCalled()
    expect(state.rpcCalls.map((c) => c.name)).toEqual(['match_ai_knowledge_fts'])
  })

  it('falls back gracefully to FTS when embedding generation fails', async () => {
    const { db, state } = makeDb()
    state.fts = [{ id: 'f1', content: 'Fallback FTS' }]
    h.embedTexts.mockRejectedValueOnce(new Error('provider down'))

    const out = await retrieveKnowledge(
      db,
      'acct',
      { embeddingConfig: OPENAI_CFG },
      'q',
    )
    expect(out).toEqual(['Fallback FTS'])
    expect(state.rpcCalls.map((c) => c.name)).toEqual(['match_ai_knowledge_fts'])
  })
})

describe('ingestDocument', () => {
  it('embeds chunks with inputType=passage and tags provider/model', async () => {
    const { db, state } = makeDb()
    const res = await ingestDocument(
      db,
      'acct',
      { embeddingConfig: NVIDIA_CFG },
      'doc-1',
      'hello world',
    )
    expect(res).toEqual({ embedded: true, reindexRequired: false })
    expect(h.embedTexts).toHaveBeenCalledWith(NVIDIA_CFG, ['hello world'], {
      inputType: 'passage',
    })
    expect(state.deletedFor).toBe('doc-1')
    expect(state.inserted).toHaveLength(1)
    expect(state.inserted![0].embedding).toBe('[0,0]')
    expect(state.inserted![0].embedding_provider).toBe('nvidia')
    expect(state.inserted![0].embedding_model).toBe(
      'nvidia/llama-3.2-nv-embedqa-1b-v2',
    )
    expect(state.configUpdated).toMatchObject({
      embeddings_index_provider: 'nvidia',
      embeddings_index_model: 'nvidia/llama-3.2-nv-embedqa-1b-v2',
    })
  })

  it('stores lexical-only chunks when index model mismatch exists (never mixes models)', async () => {
    const { db, state } = makeDb()
    const res = await ingestDocument(
      db,
      'acct',
      {
        embeddingConfig: NVIDIA_CFG,
        index: {
          provider: 'openai',
          model: 'text-embedding-3-small',
          baseUrl: null,
          indexedAt: '2026-01-01T00:00:00Z',
        },
      },
      'doc-1',
      'hello world',
    )
    expect(res).toEqual({
      embedded: false,
      reindexRequired: true,
      reason: 'model_changed',
    })
    expect(h.embedTexts).not.toHaveBeenCalled()
    expect(state.inserted![0].embedding).toBeNull()
    expect(state.inserted![0].embedding_provider).toBeNull()
  })

  it('stores chunks without embeddings when there is no key', async () => {
    const { db, state } = makeDb()
    const res = await ingestDocument(
      db,
      'acct',
      { embeddingConfig: null },
      'doc-1',
      'hello world',
    )
    expect(res.embedded).toBe(false)
    expect(h.embedTexts).not.toHaveBeenCalled()
    expect(state.inserted![0].embedding).toBeNull()
  })

  it('deletes existing chunks and inserts nothing for empty content', async () => {
    const { db, state } = makeDb()
    await ingestDocument(
      db,
      'acct',
      { embeddingConfig: OPENAI_CFG },
      'doc-1',
      '   ',
    )
    expect(state.deletedFor).toBe('doc-1')
    expect(state.inserted).toBeNull()
    expect(h.embedTexts).not.toHaveBeenCalled()
  })

  it('still stores lexical chunks when embedding fails, then rethrows', async () => {
    const { db, state } = makeDb()
    h.embedTexts.mockRejectedValueOnce(new Error('rate limited'))
    await expect(
      ingestDocument(
        db,
        'acct',
        { embeddingConfig: OPENAI_CFG },
        'doc-1',
        'hello world',
      ),
    ).rejects.toThrow('rate limited')
    expect(state.inserted).toHaveLength(1)
    expect(state.inserted![0].embedding).toBeNull()
  })
})
