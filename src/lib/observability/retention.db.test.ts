import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { admin, createChat, createCompany, dropCompany, inRollback, must, provider, type Company } from '@/test/db/harness'
import { PURGED_RECORDS, purgeTechnicalRecords } from './retention'

let company: Company
let chat: Awaited<ReturnType<typeof createChat>>
const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString()

beforeAll(async () => {
  company = await createCompany('purge')
  chat = await createChat(company)
})
afterAll(() => dropCompany(company))
beforeEach(() => {
  provider.reset()
  for (const method of ['log', 'error'] as const) vi.spyOn(console, method).mockImplementation(() => {})
})

const insert = async (table: string, rows: object[]) =>
  (await must(admin.from(table).insert(rows).select())) as Array<Record<string, string>>
const owner = () => ({ account_id: company.accountId, user_id: company.ownerId })
const left = async (table: string, rows: Array<Record<string, string>>, key = 'id') => {
  const found = await must(admin.from(table).select(key).in(key, rows.map((row) => row[key])))
  const ids = new Set((found as unknown as Array<Record<string, string>>).map((row) => row[key]))
  return rows.map((row) => ids.has(row[key]))
}

it('borra a cada lado del plazo solo lo que toca (PRIV-007, DB-004)', async () => {
  const sides = [daysAgo(91), daysAgo(89)]
  const [automation] = await insert('automations', [{ ...owner(), name: 'A', trigger_type: 'new_contact_created' }])
  const [flow] = await insert('flows', [{ ...owner(), name: 'F', trigger_type: 'manual' }])
  const logs = await insert('automation_logs', [...sides, daysAgo(200)].map((created_at) => ({
    ...owner(), automation_id: automation.id, trigger_event: 't', status: 'success', created_at,
  })))
  const waits = await insert('automation_pending_executions', [
    ...sides.map((run_at) => ({ run_at, status: 'done', log_id: null })),
    ...sides.map((run_at) => ({ run_at, status: 'cancelled', log_id: null })),
    // Un paso que aún espera, con un historial muy antiguo.
    { run_at: daysAgo(-5), status: 'pending', log_id: logs[2].id },
  ].map((row) => ({ ...owner(), automation_id: automation.id, next_step_position: 0, context: { message_text: 'x' }, ...row })))
  const runs = await insert('flow_runs', [
    ...sides.map((at) => ({ status: 'completed', started_at: at, last_advanced_at: at, vars: { dni: 'x' } })),
    { status: 'active', started_at: daysAgo(200), last_advanced_at: daysAgo(200), vars: { dni: 'x' } },
  ].map((row) => ({ ...owner(), flow_id: flow.id, contact_id: chat.contactId, ...row })))
  const events = await insert('flow_run_events', [
    { flow_run_id: runs[0].id, created_at: sides[0] },
    { flow_run_id: runs[1].id, created_at: sides[1] },
    { flow_run_id: runs[2].id, created_at: sides[0] },
  ].map((row) => ({ event_type: 'reply_received', payload: { text: 'x' }, ...row })))
  const notices = await insert('notifications', sides.map((created_at) => ({
    ...owner(), type: 'task_due', title: 'x', created_at,
  })))
  const dispatches = await insert('ai_reply_dispatches', sides.map((created_at, i) => ({
    account_id: company.accountId, conversation_id: chat.conversationId, source_kind: 'message',
    source_id: `purge-${i}`, activity_at: created_at, created_at,
  })))
  const states = await insert('ai_conversation_state_events', sides.map((created_at) => ({
    account_id: company.accountId, conversation_id: chat.conversationId, next_reason: 'manual', created_at,
  })))
  const statuses = await insert('pending_message_statuses', [2, 0].map((days) => ({
    account_id: company.accountId, wamid: `purge-${days}`, status: 'sent', status_at: daysAgo(days), received_at: daysAgo(days),
  })))
  const usage = await insert('ai_usage_log', [420, 91].map((days) => ({
    account_id: company.accountId, mode: 'draft', provider: 'openai', model: 'm', created_at: daysAgo(days),
  })))
  const calls = await insert('call_sessions', sides.map((created_at, i) => ({
    account_id: company.accountId, conversation_id: chat.conversationId, contact_id: chat.contactId,
    wa_call_id: `purge-${company.line}-${i}`, direction: 'USER_INITIATED', offer_sdp: 'v=0', answer_sdp: 'v=0',
    status: 'ended', created_at, expires_at: created_at,
  })))
  const messages = await insert('messages', [{
    conversation_id: chat.conversationId, sender_type: 'customer', content_type: 'text', content_text: 'x', created_at: daysAgo(900),
  }])

  const result = await purgeTechnicalRecords()
  expect(result.failed).toBe(0)
  expect(result.purged).toMatchObject({ automation_logs: 1, ai_reply_dispatches: 1 })

  expect(await left('automation_logs', logs)).toEqual([false, true, true])
  expect(await left('automation_pending_executions', waits)).toEqual([false, true, false, true, true])
  expect(await left('flow_run_events', events)).toEqual([false, true, true])
  expect(await left('notifications', notices)).toEqual([false, true])
  expect(await left('ai_reply_dispatches', dispatches)).toEqual([false, true])
  expect(await left('ai_conversation_state_events', states)).toEqual([false, true])
  expect(await left('pending_message_statuses', statuses, 'wamid')).toEqual([false, true])
  expect(await left('ai_usage_log', usage)).toEqual([false, true])
  expect(await left('messages', messages)).toEqual([true])

  const vars = await must(admin.from('flow_runs').select('id, vars').in('id', runs.map((row) => row.id)))
  expect(runs.map((row) => vars.find(({ id }) => id === row.id)?.vars)).toEqual([{}, { dni: 'x' }, { dni: 'x' }])
  const sdp = await must(admin.from('call_sessions').select('id, offer_sdp, answer_sdp').in('id', calls.map((row) => row.id)))
  expect(calls.map((row) => sdp.find(({ id }) => id === row.id)?.answer_sdp)).toEqual([null, 'v=0'])
})

it('si una tabla falla, sigue con las demás y lo dice', async () => {
  provider.dbFail = (url, init) => url.includes('/rpc/purge_technical_records') && String(init?.body).includes('"notifications"')
  expect((await purgeTechnicalRecords()).failed).toBe(1)
})

it('una tabla que no se acaba no deja a las demás sin purgar', async () => {
  const realFetch = globalThis.fetch
  const asked = new Set<string>()
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (!String(input).includes('/rpc/purge_technical_records')) return realFetch(input, init)
    const { p_kind } = JSON.parse(String(init?.body)) as { p_kind: string }
    asked.add(p_kind)
    if (p_kind !== PURGED_RECORDS[0]) return Response.json(0)
    await new Promise((resolve) => setTimeout(resolve, 50))
    return Response.json(1000)
  }) as typeof fetch
  try {
    await purgeTechnicalRecords({ budgetMs: 200 })
  } finally {
    globalThis.fetch = realFetch
  }
  expect([...asked].sort()).toEqual([...PURGED_RECORDS].sort())
})

it('borrar el historial no recorre todas las esperas por cada fila (DB-004)', async () => {
  const purged = await inRollback(async (db) => {
    const { rows: [automation] } = await db.query(
      "insert into automations (account_id, user_id, name, trigger_type) values ($1, $2, 'A', 'new_contact_created') returning id",
      [company.accountId, company.ownerId],
    )
    const ids = [company.accountId, company.ownerId, automation.id]
    await db.query(
      `insert into automation_logs (account_id, user_id, automation_id, trigger_event, status, created_at)
       select $1, $2, $3, 't', 'success', now() - interval '100 days' from generate_series(1, 1000)`, ids)
    await db.query(
      `insert into automation_pending_executions (account_id, user_id, automation_id, next_step_position, run_at, status)
       select $1, $2, $3, 0, now(), 'done' from generate_series(1, 60000)`, ids)
    // Unas cien veces lo que tarda; recorriendo la tabla harían falta segundos.
    await db.query("set local statement_timeout = '500ms'")
    const { rows: [result] } = await db.query("select purge_technical_records('automation_logs', 1000) as count")
    return result.count
  })
  expect(purged).toBe(1000)
}, 60_000)

it('una sesión no puede purgar', async () => {
  const { error } = await company.members.owner.client.rpc('purge_technical_records', { p_kind: 'audit_log' })
  expect(error).not.toBeNull()
})
