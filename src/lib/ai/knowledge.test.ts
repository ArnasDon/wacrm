import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const h = vi.hoisted(() => ({ embedTexts: vi.fn() }))
vi.mock('./embeddings', () => ({
  embedTexts: h.embedTexts,
  toVectorLiteral: (v: number[]) => `[${v.join(',')}]`,
}))

import { retrieveKnowledge, ingestDocument } from './knowledge'

interface FakeState {
  semantic: { id: string; content: string }[]
  fts: { id: string; content: string }[]
  chunkCount: number
  rpcCalls: string[]
  rpcArgs: Record<string, unknown>[]
  ftsByQuery: Record<string, { id: string; content: string }[]>
  stored: { p_account: string; p_document: string; p_chunks: Record<string, unknown>[] } | null
}

function makeDb() {
  const state: FakeState = {
    semantic: [],
    fts: [],
    chunkCount: 5, // account has a non-empty KB by default
    rpcCalls: [],
    rpcArgs: [],
    ftsByQuery: {},
    stored: null,
  }
  const db = {
    rpc: (name: string, args: Record<string, unknown>) => {
      state.rpcCalls.push(name)
      state.rpcArgs.push(args)
      if (name === 'match_ai_knowledge_semantic')
        return Promise.resolve({ data: state.semantic, error: null })
      if (name === 'match_ai_knowledge_fts')
        return Promise.resolve({ data: state.ftsByQuery[String(args.p_query)] ?? state.fts, error: null })
      if (name === 'replace_ai_knowledge_chunks') state.stored = args as FakeState['stored']
      return Promise.resolve({ data: null, error: null })
    },
    from: () => ({
      // retrieveKnowledge's empty-KB count guard.
      select: () => ({
        eq: () => Promise.resolve({ count: state.chunkCount, error: null }),
      }),
    }),
  }
  return { db: db as unknown as SupabaseClient, state }
}

beforeEach(() => {
  h.embedTexts.mockReset()
  h.embedTexts.mockImplementation(async (_key: string, inputs: string[]) =>
    inputs.map((_, i) => [i, i]),
  )
})

describe('retrieveKnowledge', () => {
  it('returns [] for an empty query without touching the DB', async () => {
    const { db, state } = makeDb()
    expect(await retrieveKnowledge(db, 'acct', { embeddingsApiKey: null }, '  ')).toEqual([])
    expect(state.rpcCalls).toEqual([])
  })

  it('short-circuits (no embed, no RPC) when the KB is empty', async () => {
    const { db, state } = makeDb()
    state.chunkCount = 0
    const out = await retrieveKnowledge(db, 'acct', { embeddingsApiKey: 'sk-x' }, 'q')
    expect(out).toEqual([])
    expect(h.embedTexts).not.toHaveBeenCalled()
    expect(state.rpcCalls).toEqual([])
  })

  it('only expands a visual search query when the account has indexed knowledge', async () => {
    const { db, state } = makeDb()
    const query = vi.fn().mockResolvedValue('ACME Model S1')
    state.chunkCount = 0
    await retrieveKnowledge(db, 'acct', { embeddingsApiKey: null }, query)
    expect(query).not.toHaveBeenCalled()

    state.chunkCount = 1
    state.ftsByQuery['ACME Model S1'] = [{ id: 's1', content: 'Model S1' }]
    expect(await retrieveKnowledge(db, 'acct', { embeddingsApiKey: null }, query)).toEqual(['Model S1'])
    expect(query).toHaveBeenCalledOnce()
  })

  it('uses lexical FTS only when there is no embeddings key', async () => {
    const { db, state } = makeDb()
    state.fts = [{ id: 'f1', content: 'F1' }]
    const out = await retrieveKnowledge(db, 'acct', { embeddingsApiKey: null }, 'q')
    expect(out).toEqual(['F1'])
    expect(state.rpcCalls).toEqual(['match_ai_knowledge_fts'])
    expect(h.embedTexts).not.toHaveBeenCalled()
  })

  it('uses semantic search when an embeddings key is present', async () => {
    const { db, state } = makeDb()
    state.semantic = [
      { id: 's1', content: 'S1' },
      { id: 's2', content: 'S2' },
      { id: 's3', content: 'S3' },
    ]
    const out = await retrieveKnowledge(db, 'acct', { embeddingsApiKey: 'sk-x' }, 'q', 3)
    expect(out).toEqual(['S1', 'S2', 'S3'])
    expect(h.embedTexts).toHaveBeenCalledTimes(1)
  })

  it('keeps room for word matches the semantic search cannot see (COV-006)', async () => {
    const { db, state } = makeDb()
    state.semantic = ['S1', 'S2', 'S3', 'S4', 'S5'].map((id) => ({ id, content: id }))
    state.fts = [{ id: 'S1', content: 'S1' }, { id: 'f1', content: 'F1' }]
    const ask = () => retrieveKnowledge(db, 'acct', { embeddingsApiKey: 'sk-x' }, 'q')
    expect(await ask()).toEqual(['S1', 'S2', 'S3', 'S4', 'F1'])
    state.fts = ['f1', 'f2', 'f3'].map((id) => ({ id, content: id }))
    expect(await ask()).toEqual(['S1', 'S2', 'S3', 'f1', 'f2'])
  })

  it.each([
    'tiene su lista de prodcutos de capilar',
    'tiene su lista de productos de capilar',
  ])('finds the capilar document when the full sentence has no exact FTS match: %s', async (query) => {
    const { db, state } = makeDb()
    const content = 'Catálogo capilar: https://heyzine.com/flip-book/4847ad1950.html'
    state.ftsByQuery.capilar = [{ id: 'capilar', content }]

    expect(await retrieveKnowledge(db, 'acct', { embeddingsApiKey: null }, query)).toEqual([content])
    expect(state.rpcArgs[0].p_query).toBe(query)
    expect(state.rpcArgs.some((args) => args.p_query === 'capilar')).toBe(true)
    expect(state.rpcArgs.every((args) => args.p_account_id === 'acct')).toBe(true)
    expect(h.embedTexts).not.toHaveBeenCalled()
  })

  it('keeps exact FTS results without broadening the query', async () => {
    const { db, state } = makeDb()
    state.fts = [{ id: 'capilar', content: 'Catálogo capilar' }]
    expect(await retrieveKnowledge(db, 'acct', { embeddingsApiKey: null }, 'catálogo capilar')).toEqual(['Catálogo capilar'])
    expect(state.rpcArgs).toHaveLength(1)
  })

  it('ranks fallback excerpts by matched terms, deduplicates, and respects k', async () => {
    const { db, state } = makeDb()
    state.ftsByQuery.shampoo = [
      { id: 'generic', content: 'Shampoo genérico' },
      { id: 'capilar', content: 'Shampoo capilar' },
    ]
    state.ftsByQuery.capilar = [
      { id: 'capilar', content: 'Shampoo capilar' },
      { id: 'other', content: 'Tónico capilar' },
    ]
    expect(await retrieveKnowledge(db, 'acct', { embeddingsApiKey: null }, 'quiero shampoo capilar', 2)).toEqual(['Shampoo capilar', 'Shampoo genérico'])
  })

  it('bounds fallback calls and never retries a one-word query', async () => {
    const { db, state } = makeDb()
    await retrieveKnowledge(db, 'acct', { embeddingsApiKey: null }, 'capilar')
    expect(state.rpcCalls).toHaveLength(1)
    state.rpcCalls = []
    await retrieveKnowledge(db, 'acct', { embeddingsApiKey: null }, 'uno dos tres cuatro cinco seis siete ocho nueve diez')
    expect(state.rpcCalls.length).toBeLessThanOrEqual(7)
  })

  it('tops up with FTS and dedupes when semantic is short', async () => {
    const { db, state } = makeDb()
    state.semantic = [
      { id: 's1', content: 'S1' },
      { id: 's2', content: 'S2' },
    ]
    state.fts = [
      { id: 's2', content: 'S2-dup' }, // dedup by id
      { id: 'f1', content: 'F1' },
    ]
    const out = await retrieveKnowledge(db, 'acct', { embeddingsApiKey: 'sk-x' }, 'q', 3)
    expect(out).toEqual(['S1', 'S2', 'F1'])
  })
})

describe('ingestDocument', () => {
  it('embeds chunks when a key is present', async () => {
    const { db, state } = makeDb()
    await ingestDocument(db, 'acct', { embeddingsApiKey: 'sk-x' }, 'doc-1', 'hello world')
    expect(state.stored).toEqual({
      p_account: 'acct', p_document: 'doc-1', p_chunks: [{ content: 'hello world', embedding: '[0,0]' }],
    })
  })

  it('stores chunks without embeddings when there is no key', async () => {
    const { db, state } = makeDb()
    await ingestDocument(db, 'acct', { embeddingsApiKey: null }, 'doc-1', 'hello world')
    expect(h.embedTexts).not.toHaveBeenCalled()
    expect(state.stored!.p_chunks[0].embedding).toBeNull()
  })

  it('leaves no chunks for empty content', async () => {
    const { db, state } = makeDb()
    await ingestDocument(db, 'acct', { embeddingsApiKey: 'sk-x' }, 'doc-1', '   ')
    expect(state.stored!.p_chunks).toEqual([])
    expect(h.embedTexts).not.toHaveBeenCalled()
  })

  it('does not touch the stored chunks until the embeddings are ready (DB-005)', async () => {
    const { db, state } = makeDb()
    h.embedTexts.mockImplementationOnce(async () => {
      expect(state.rpcCalls).toEqual([])
      return [[1, 1]]
    })
    await ingestDocument(db, 'acct', { embeddingsApiKey: 'sk-x' }, 'doc-1', 'hello world')
    expect(state.rpcCalls).toEqual(['replace_ai_knowledge_chunks'])
  })

  it('still stores lexical chunks when embedding fails, then rethrows', async () => {
    const { db, state } = makeDb()
    h.embedTexts.mockRejectedValueOnce(new Error('rate limited'))
    await expect(
      ingestDocument(db, 'acct', { embeddingsApiKey: 'sk-x' }, 'doc-1', 'hello world'),
    ).rejects.toThrow('rate limited')
    expect(state.stored!.p_chunks).toEqual([{ content: 'hello world', embedding: null }])
  })
})
