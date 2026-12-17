import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { admin, createCompany, dropCompany, must, type Company, type Role } from '@/test/db/harness'

const session = vi.hoisted(() => ({ client: null as unknown }))
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => session.client }))
const { GET } = await import('./route')

let company: Company
let other: Company
const usage = (account_id: string, created_at: string, over = {}) => ({
  account_id, created_at, mode: 'auto_reply', provider: 'openai', model: 'gpt', prompt_tokens: 900, completion_tokens: 100, total_tokens: 1000, ...over,
})
beforeAll(async () => {
  company = await createCompany('consumo')
  other = await createCompany('consumo-otra')
  const now = Date.now()
  const rows = [
    ...Array.from({ length: 1500 }, (_, i) => usage(company.accountId, new Date(now - i * 60_000).toISOString())),
    usage(company.accountId, new Date(now).toISOString(), { mode: 'summary', model: 'mini', total_tokens: 7 }),
    usage(company.accountId, new Date(now - 60 * 86_400_000).toISOString()),
    usage(other.accountId, new Date(now).toISOString()),
  ]
  for (let i = 0; i < rows.length; i += 500) await must(admin.from('ai_usage_log').insert(rows.slice(i, i + 500)).select('id'))
}, 120_000)
afterAll(async () => {
  await dropCompany(company)
  await dropCompany(other)
})

const read = (role: Role, query = '') => {
  session.client = company.members[role].client
  return GET(new Request(`http://localhost/api/ai/usage${query}`))
}

it.each(['owner', 'admin'] as const)('el consumo suma todas las llamadas del periodo (BE-003): %s', async (role) => {
  const body = await (await read(role)).json()
  expect(body).toMatchObject({
    window_days: 30,
    truncated: false,
    totals: { calls: 1501, prompt_tokens: 1501 * 900, completion_tokens: 1501 * 100, total_tokens: 1_500_007 },
    by_mode: { auto_reply: { calls: 1500, tokens: 1_500_000 }, draft: { calls: 0, tokens: 0 }, summary: { calls: 1, tokens: 7 } },
    by_model: [{ model: 'gpt', provider: 'openai', calls: 1500, tokens: 1_500_000 }, { model: 'mini', calls: 1 }],
  })
  expect(body.daily).toHaveLength(30)
  expect(body.daily.reduce((sum: number, day: { tokens: number }) => sum + day.tokens, 0)).toBe(body.totals.total_tokens)
})

it('el periodo se puede elegir, y quien no administra no lo ve', async () => {
  expect((await (await read('owner', '?days=90')).json()).totals.calls).toBe(1502)
  expect((await read('agent')).status).toBe(403)
})
