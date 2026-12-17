import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'

import { encrypt } from '@/lib/whatsapp/encryption'
import { admin, createCompany, dropCompany, inRollback, must, type Company } from '@/test/db/harness'

const embeddings = vi.hoisted(() => ({ down: false, calls: 0, during: async () => {} }))
vi.mock('./embeddings', async (original) => ({
  ...await original<typeof import('./embeddings')>(),
  // Vector por longitud: ningún parecido real con la pregunta.
  embedTexts: async (_key: string, inputs: string[]) => {
    embeddings.calls++
    await embeddings.during()
    if (embeddings.down) throw new Error('límite del proveedor')
    return inputs.map((text) => {
      const vector = new Array(1536).fill(0)
      vector[0] = 0.5
      vector[(text.length % 1535) + 1] = 1
      return vector
    })
  },
}))

import { embedPendingChunks, ingestDocument, retrieveKnowledge } from './knowledge'

let a: Company
let b: Company
beforeAll(async () => {
  a = await createCompany('kb-a')
  b = await createCompany('kb-b')
})
afterAll(async () => {
  await dropCompany(a)
  await dropCompany(b)
})
beforeEach(async () => {
  embeddings.down = false
  embeddings.calls = 0
  embeddings.during = async () => {}
  for (const company of [a, b]) await admin.from('ai_knowledge_documents').delete().eq('account_id', company.accountId)
})

const KEY = { embeddingsApiKey: 'k' }
const NO_KEY = { embeddingsApiKey: null }
async function document(company: Company, content: string, config: { embeddingsApiKey: string | null } = NO_KEY) {
  const row = await must(admin.from('ai_knowledge_documents')
    .insert({ account_id: company.accountId, created_by: company.ownerId, title: 't', content }).select('id').single())
  await ingestDocument(admin, company.accountId, config, row.id, content).catch(() => {})
  return row.id as string
}
const ask = (company: Company, question: string, config = NO_KEY as { embeddingsApiKey: string | null }) =>
  retrieveKnowledge(admin, company.accountId, config, question)
const chunks = (documentId: string) => must(admin.from('ai_knowledge_chunks')
  .select('id, content, embedding').eq('document_id', documentId).order('chunk_index'))

describe('tildes y plurales (COV-005)', () => {
  const WARRANTY = 'Garantía: todos los equipos tienen garantía de doce meses.'
  const RETURNS = 'Devoluciones: se aceptan devoluciones dentro de treinta días.'
  const ADDRESS = 'Atención presencial en la dirección Av. Siempre Viva 123.'
  const SHIPPING = 'Envíos: el despacho a provincias tarda tres días hábiles.'

  test.each([
    ['¿tienen garantía?', WARRANTY],
    ['tienen garantia?', WARRANTY],
    ['cuanto dura la garantia', WARRANTY],
    ['puedo hacer una devolución?', RETURNS],
    ['puedo hacer una devolucion?', RETURNS],
    ['¿aceptan devoluciones?', RETURNS],
    ['cual es la direccion', ADDRESS],
    ['¿cuál es la dirección?', ADDRESS],
    ['envio', SHIPPING],
    ['ENVÍO A PROVINCIA', SHIPPING],
  ])('%s', async (question, expected) => {
    for (const text of [WARRANTY, RETURNS, ADDRESS, SHIPPING]) await document(a, text)
    expect((await ask(a, question))[0]).toBe(expected)
  })

  test('otra empresa no ve estos textos', async () => {
    await document(a, WARRANTY)
    await document(b, 'Otro texto')
    expect(await ask(b, 'garantia')).toEqual([])
  })
})

describe('documentos sin vector (COV-006)', () => {
  const MISSING = 'Envíos: el despacho a provincias tarda tres días hábiles.'
  const useKey = () => must(admin.from('ai_configs').upsert({
    account_id: b.accountId, provider: 'openai', model: 'm', api_key: encrypt('k'), embeddings_api_key: encrypt('k'), is_active: true,
  }, { onConflict: 'account_id' }).select('account_id'))

  async function fiveOthersAndOneMissing() {
    for (let i = 0; i < 5; i++) await document(b, `Tema general número ${i} sobre la empresa ${'x'.repeat(i)}`, KEY)
    embeddings.down = true
    const id = await document(b, MISSING, KEY)
    embeddings.down = false
    return id
  }

  test('aparece por sus palabras aunque haya cinco con vector', async () => {
    await fiveOthersAndOneMissing()
    expect(await ask(b, 'despacho provincias', KEY)).toContain(MISSING)
  })

  test('su vector se completa solo, con intentos espaciados', async () => {
    await useKey()
    const id = await fiveOthersAndOneMissing()
    expect((await chunks(id))[0].embedding).toBeNull()

    embeddings.down = true
    await expect(embedPendingChunks(admin)).rejects.toThrow()
    embeddings.down = false
    embeddings.calls = 0
    expect(await embedPendingChunks(admin)).toBe(0) // aún no toca
    expect(embeddings.calls).toBe(0)

    await must(admin.from('ai_knowledge_chunks').update({ embedding_retry_at: new Date(0).toISOString() })
      .eq('document_id', id).select('id'))
    expect(await embedPendingChunks(admin)).toBe(1)
    expect((await chunks(id))[0].embedding).not.toBeNull()
  })
})

describe('reindexar no deja huecos (DB-005)', () => {
  test('mientras se calculan los vectores se sigue respondiendo con el texto anterior', async () => {
    const id = await document(a, 'Horario anterior')
    let seen: unknown
    embeddings.during = async () => { seen = (await chunks(id)).map((row) => row.content) }
    await ingestDocument(admin, a.accountId, KEY, id, 'Horario nuevo')
    expect(seen).toEqual(['Horario anterior'])
    expect((await chunks(id)).map((row) => row.content)).toEqual(['Horario nuevo'])
  })

  test('si falla la inserción, queda el estado anterior', async () => {
    const id = await document(a, 'Horario anterior')
    const { error } = await admin.rpc('replace_ai_knowledge_chunks', {
      p_account: a.accountId, p_document: id, p_chunks: [{ content: 'Horario nuevo', embedding: '[1,2]' }],
    })
    expect(error).not.toBeNull()
    expect((await chunks(id)).map((row) => row.content)).toEqual(['Horario anterior'])
  })

  test('solo un administrador de la misma empresa reindexa', async () => {
    const id = await document(a, 'Horario anterior')
    const swap = (company: Company, role: 'owner' | 'agent') => company.members[role].client.rpc('replace_ai_knowledge_chunks', {
      p_account: a.accountId, p_document: id, p_chunks: [{ content: 'x', embedding: null }],
    })
    expect((await swap(b, 'owner')).error).not.toBeNull()
    expect((await swap(a, 'agent')).error).not.toBeNull()
    expect((await chunks(id)).map((row) => row.content)).toEqual(['Horario anterior'])
    expect((await swap(a, 'owner')).error).toBeNull()
    await inRollback(async (db, as) => {
      await as(a.ownerId)
      await expect(db.query('select * from public.claim_ai_embedding_backlog(1)')).rejects.toMatchObject({ code: '42501' })
    })
  })
})
