import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest'

import { encrypt } from '@/lib/whatsapp/encryption'
import { admin, createChat, createCompany, dropCompany, must, provider, type Company } from '@/test/db/harness'

const session = vi.hoisted(() => ({ client: null as unknown }))
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => session.client }))

import { POST } from '@/app/api/calls/consent/route'
import { processCallTranscripts } from './transcription'

// PRIV-004: al retirar la autorización o apagar la IA no sale texto hacia el proveedor.
let company: Company
beforeAll(async () => {
  company = await createCompany('trans')
  session.client = company.members.owner.client
})
afterAll(() => dropCompany(company))

const ai = (is_active: boolean) => must(admin.from('ai_configs').upsert({
  account_id: company.accountId, provider: 'openai', model: 'm', api_key: encrypt('k'), is_active,
}, { onConflict: 'account_id' }).select('account_id'))
beforeEach(async () => {
  provider.reset()
  await ai(true)
})

async function consent(contactId: string, granted: boolean) {
  const response = await POST(new Request('http://localhost/api/calls/consent', {
    method: 'POST', body: JSON.stringify({ contactId, granted, source: 'chat', reference: 'ref', purpose: 'calidad' }),
  }))
  expect(response.status).toBe(201)
  return response.json()
}
let seq = 0
async function pendingSummary() {
  const { contactId, conversationId } = await createChat(company)
  await consent(contactId, true)
  const { id: consentId } = await must(admin.from('call_transcription_consents').select('id').eq('contact_id', contactId).single())
  const call = await must(admin.from('call_sessions').insert({
    account_id: company.accountId, conversation_id: conversationId, contact_id: contactId, phone_number_id: company.line,
    wa_call_id: `wacid.${Date.now()}${++seq}`, direction: 'USER_INITIATED', status: 'ended', ended_at: new Date().toISOString(), offer_sdp: 'x',
  }).select('id').single())
  await must(admin.from('call_transcripts').insert({
    call_session_id: call.id, account_id: company.accountId, consent_id: consentId,
    state: 'available', transcript_text: 'Texto de la llamada', summary_state: 'pending', next_attempt_at: new Date(0).toISOString(),
  }).select('call_session_id'))
  return { contactId, callId: call.id as string }
}
const stored = (callId: string) => must(admin.from('call_transcripts')
  .select('state, summary_state, transcript_text, summary_text').eq('call_session_id', callId).single())

test('con autorización vigente se resume', async () => {
  const { callId } = await pendingSummary()
  await processCallTranscripts()
  expect(await stored(callId)).toMatchObject({ summary_state: 'available', summary_text: 'Respuesta de la IA' })
})

test('retirar la autorización cancela el resumen pendiente, conserva el texto y lo dice', async () => {
  const { contactId, callId } = await pendingSummary()
  expect(await consent(contactId, false)).toEqual({ success: true, retained: 1 })
  expect(await stored(callId)).toEqual({
    state: 'available', summary_state: 'idle', transcript_text: 'Texto de la llamada', summary_text: null,
  })
  await processCallTranscripts()
  expect(provider.calls).toEqual([])
})

test('retirarla mientras se genera descarta el resultado', async () => {
  const { contactId, callId } = await pendingSummary()
  provider.ai = async () => {
    await consent(contactId, false)
    return 'Resumen tardío'
  }
  await processCallTranscripts()
  expect(await stored(callId)).toMatchObject({ summary_state: 'idle', summary_text: null })
})

test('con la IA apagada no se envía nada', async () => {
  const { callId } = await pendingSummary()
  await ai(false)
  await processCallTranscripts()
  expect(provider.calls).toEqual([])
  expect(await stored(callId)).toMatchObject({ summary_state: 'idle' })
})
