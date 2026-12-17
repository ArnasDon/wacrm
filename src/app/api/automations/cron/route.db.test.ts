import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { GET as sweepFlows } from '@/app/api/flows/cron/route'
import { admin, createChat, createCompany, dropCompany, must, provider, type Company } from '@/test/db/harness'
import { GET } from './route'

let company: Company
let contactId: string
const run = (route = GET) =>
  route(new Request('http://localhost/cron', { headers: { 'x-cron-secret': 'test-cron-secret' } }))
const heartbeat = (name: string) =>
  must(admin.from('cron_heartbeats').select('*').eq('name', name).single())

beforeAll(async () => {
  company = await createCompany('cron')
  contactId = (await createChat(company)).contactId
})
afterAll(() => dropCompany(company))
beforeEach(() => {
  provider.reset()
  for (const method of ['log', 'warn', 'error'] as const) vi.spyOn(console, method).mockImplementation(() => {})
})

async function dueWait(active = true) {
  const owner = { account_id: company.accountId, user_id: company.ownerId }
  const automation = await must(admin.from('automations').insert({
    ...owner, name: 'Espera', trigger_type: 'new_contact_created', is_active: active,
  }).select('id').single())
  await must(admin.from('automation_steps').insert([
    { automation_id: automation.id, step_type: 'wait', step_config: { amount: 1, unit: 'minutes' }, position: 0 },
    { automation_id: automation.id, step_type: 'send_message', step_config: { text: 'Hola' }, position: 1 },
  ]).select('id'))
  const history = await must(admin.from('automation_logs').insert({
    ...owner, automation_id: automation.id, contact_id: contactId, trigger_event: 'new_contact_created', status: 'partial',
  }).select('id').single())
  await must(admin.from('automation_pending_executions').insert({
    ...owner, automation_id: automation.id, contact_id: contactId, log_id: history.id, next_step_position: 1,
    context: {}, run_at: new Date(Date.now() - 60_000).toISOString(),
  }).select('id'))
}

describe('cron de automatizaciones (OBS-004)', () => {
  it('responde 200 y deja latido cuando todo fue bien', async () => {
    await dueWait()
    const response = await run()
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ processed: 1, failed: 0 })
    expect(await heartbeat('automations')).toMatchObject({ processed: 1, failed: 0, consecutive_failures: 0 })
  })

  it('responde 500 si falla su único trabajo, y conserva el último éxito', async () => {
    await dueWait()
    const before = await heartbeat('automations')
    provider.meta = () => Response.json({ error: { message: 'no disponible', code: 2 } }, { status: 503 })
    const response = await run()
    expect(response.status).toBe(500)
    expect(await response.json()).toMatchObject({ processed: 0, failed: 1 })
    const after = await heartbeat('automations')
    expect(after).toMatchObject({ failed: 1, consecutive_failures: 1, last_ok_at: before.last_ok_at })
  })

  it('una automatización apagada durante la espera no es un fallo', async () => {
    await dueWait(false)
    expect((await run()).status).toBe(200)
  })

  it('responde 500 si no se pueden reabrir los chats pospuestos', async () => {
    provider.dbFail = (url) => url.includes('/rpc/reopen_due_conversations')
    const response = await run()
    expect(response.status).toBe(500)
    expect(await response.json()).toMatchObject({ failed: 1 })
  })

  it('el de flujos también lo dice si no puede leer', async () => {
    provider.dbFail = (url) => url.includes('/rpc/expire_flow_runs')
    expect((await run(sweepFlows)).status).toBe(500)
    provider.reset()
    expect((await run(sweepFlows)).status).toBe(200)
  })
})
