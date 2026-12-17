import { afterAll, beforeAll, expect, it } from 'vitest'
import { admin, createCompany, dropCompany, must, type Company } from '@/test/db/harness'
import { pickRoundRobinDealAssignee } from './round-robin'

let company: Company
/** profiles.id of each member, oldest first. */
let members: string[]
let deal: Record<string, unknown>
beforeAll(async () => {
  company = await createCompany('reparto')
  members = (await must(admin.from('profiles').select('id').eq('account_id', company.accountId).order('created_at').order('id')))
    .map((row) => row.id as string)
  const base = { account_id: company.accountId, user_id: company.ownerId }
  const pipeline = await must(admin.from('pipelines').insert({ ...base, name: 'Ventas' }).select('id').single())
  const stage = await must(admin.from('pipeline_stages').insert({ pipeline_id: pipeline.id, name: 'Nuevo', position: 0 }).select('id').single())
  deal = { ...base, pipeline_id: pipeline.id, stage_id: stage.id, title: 'Pedido', value: 1, status: 'open' }
})
afterAll(() => dropCompany(company))

const give = (assigned_to: string, count: number, status = 'open') =>
  must(admin.from('deals').insert(Array.from({ length: count }, () => ({ ...deal, assigned_to, status }))).select('id'))

it('reparte por turnos cuando todos llevan lo mismo', async () => {
  const picked: string[] = []
  for (let i = 0; i < members.length; i++) {
    const next = (await pickRoundRobinDealAssignee(admin, company.accountId))!
    picked.push(next)
    await give(next, 1)
  }
  expect(picked).toEqual(members)
})

it('cuenta todos los negocios abiertos, aunque pasen de 1.000 (BE-003)', async () => {
  const [first, second, ...rest] = members
  // Con una muestra de 1.000 filas, «second» parecería el menos cargado.
  for (const id of [first, ...rest]) await give(id, 400)
  await give(second, 450)
  expect(await pickRoundRobinDealAssignee(admin, company.accountId)).toBe(first)
  await give(first, 1)
  expect(await pickRoundRobinDealAssignee(admin, company.accountId)).toBe(rest[0])
})

it('lo ganado o perdido no pesa, y una empresa sin miembros no da a nadie', async () => {
  const before = await pickRoundRobinDealAssignee(admin, company.accountId)
  await give(before!, 5, 'won')
  expect(await pickRoundRobinDealAssignee(admin, company.accountId)).toBe(before)
  expect(await pickRoundRobinDealAssignee(admin, '00000000-0000-4000-8000-000000000000')).toBeNull()
})

it('la carga del equipo solo la pregunta el servidor', async () => {
  const { error } = await company.members.agent.client.rpc('least_loaded_member', { p_account_id: company.accountId })
  expect(error?.code).toBe('42501')
})
