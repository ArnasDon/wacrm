import { afterAll, beforeAll, expect, test } from 'vitest'

import { encrypt } from '@/lib/whatsapp/encryption'
import { admin, createChat, createCompany, dropCompany, must, provider, type Company } from '@/test/db/harness'
import { runAiSummaryJobs } from './summary'

let big: Company
let small: Company
beforeAll(async () => {
  big = await createCompany('sum-a')
  small = await createCompany('sum-b')
  for (const company of [big, small]) {
    await must(admin.from('ai_configs').insert({
      account_id: company.accountId, provider: 'openai', model: 'm', api_key: encrypt('k'), is_active: true, summary_on_close: true,
    }).select('account_id'))
  }
})
afterAll(async () => {
  await dropCompany(big)
  await dropCompany(small)
})

const add = (conversationId: string, content_text: string) => must(admin.from('messages').insert({
  conversation_id: conversationId, sender_type: 'customer', content_type: 'text', content_text,
}).select('id'))
const close = async (conversationId: string) => {
  await must(admin.from('conversations').update({ status: 'open' }).eq('id', conversationId).select('id'))
  await must(admin.from('conversations').update({ status: 'closed' }).eq('id', conversationId).select('id'))
}
const note = (conversationId: string) => must(admin.from('ai_conversation_summaries')
  .select('note_text, covered_messages, extensions_since_rebuild').eq('conversation_id', conversationId).single())

test('la cola se reparte entre empresas (SCALE-004)', async () => {
  for (let i = 0; i < 3; i++) {
    const { conversationId } = await createChat(big)
    await add(conversationId, 'hola')
    await close(conversationId)
  }
  const late = await createChat(small)
  await add(late.conversationId, 'hola')
  await close(late.conversationId)

  expect(await runAiSummaryJobs(admin, { limit: 2 })).toMatchObject({ generated: 2 })
  expect((await note(late.conversationId)).note_text).toBe('Respuesta de la IA')
  expect(await runAiSummaryJobs(admin, { limit: 20 })).toMatchObject({ claimed: 2, generated: 2 })
})

test('un mensaje nuevo amplía la nota en una llamada (SCALE-004)', async () => {
  const { conversationId } = await createChat(small)
  for (const text of ['quiero cinco unidades', 'para Lima']) await add(conversationId, text)
  await close(conversationId)
  provider.ai = async () => '- Pide cinco unidades'
  await runAiSummaryJobs(admin, { limit: 20 })
  expect(await note(conversationId)).toMatchObject({ covered_messages: 2, extensions_since_rebuild: 0 })

  await add(conversationId, 'mejor siete')
  await close(conversationId)
  provider.reset()
  provider.ai = async () => '- Pide siete unidades'
  await runAiSummaryJobs(admin, { limit: 20 })
  expect(provider.calls).toHaveLength(1)
  const sent = JSON.stringify(provider.calls[0].body)
  expect(sent).toContain('mejor siete')
  expect(sent).toContain('- Pide cinco unidades')
  expect(sent).not.toContain('para Lima')
  expect(await note(conversationId)).toEqual({
    note_text: '- Pide siete unidades', covered_messages: 3, extensions_since_rebuild: 1,
  })
})
