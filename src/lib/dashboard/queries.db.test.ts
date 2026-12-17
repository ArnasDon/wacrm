import { afterAll, beforeAll, expect, it } from 'vitest'
import { createChat, createCompany, dropCompany, ROLES, type Company } from '@/test/db/harness'
import { loadActivity, loadConversationsSeries, loadMetrics, loadPipelineDonut, loadResponseTime } from './queries'

let company: Company
beforeAll(async () => {
  company = await createCompany('panel')
  await createChat(company)
})
afterAll(() => dropCompany(company))

// El panel se detiene ante un error: un rol sin acceso a una tabla debe
// recibir una lista vacía, no un rechazo.
it.each(ROLES)('el panel carga entero con el rol %s', async (role) => {
  const db = company.members[role].client
  const [metrics, series, , , activity] = await Promise.all([
    loadMetrics(db), loadConversationsSeries(db, 7), loadPipelineDonut(db), loadResponseTime(db), loadActivity(db, 50),
  ])
  expect(metrics.newContactsToday.current).toBe(1)
  expect(series).toHaveLength(7)
  expect(activity).toContainEqual(expect.objectContaining({ text: 'contact', values: { who: 'Cliente sintético' } }))
})
