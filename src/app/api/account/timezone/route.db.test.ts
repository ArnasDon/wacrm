import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { admin, createCompany, dropCompany, must, type Company, type Role } from '@/test/db/harness'

const session = vi.hoisted(() => ({ client: null as unknown }))
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => session.client }))
const { PUT } = await import('./route')

let company: Company
let other: Company
beforeAll(async () => {
  company = await createCompany('zona')
  other = await createCompany('zona-otra')
})
afterAll(async () => {
  await dropCompany(company)
  await dropCompany(other)
})

const save = (role: Role, body: unknown) => {
  session.client = company.members[role].client
  return PUT(new Request('http://localhost/api/account/timezone', { method: 'PUT', body: JSON.stringify(body) }))
}
const stored = async (of = company) =>
  (await must(admin.from('accounts').select('timezone').eq('id', of.accountId).single())).timezone

it.each(['owner', 'admin'] as const)('%s cambia la zona de su empresa, y solo de la suya', async (role) => {
  const timezone = role === 'owner' ? 'America/Bogota' : 'Europe/Madrid'
  const response = await save(role, { timezone })
  expect(response.status).toBe(200)
  expect(await response.json()).toEqual({ timezone })
  expect(await stored()).toBe(timezone)
  expect(await stored(other)).toBe('America/Lima')
})

it.each(['supervisor', 'agent', 'viewer'] as const)('%s no puede', async (role) => {
  const before = await stored()
  expect((await save(role, { timezone: 'UTC' })).status).toBe(403)
  expect(await stored()).toBe(before)
})

it.each([null, {}, { timezone: 5 }, { timezone: '' }, { timezone: 'Marte/Olimpo' }, { timezone: '+05:00' }])(
  'rechaza lo que no es una zona: %j', async (body) => {
    const before = await stored()
    expect((await save('owner', body)).status).toBe(400)
    expect(await stored()).toBe(before)
  },
)
