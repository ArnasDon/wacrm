import { describe, expect, it } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { fakeDb, type DbCall } from '@/components/contacts/testing'
import { loadActivity, loadConversationsSeries, loadMetrics, loadPipelineDonut, loadResponseTime } from './queries'

const LOADERS = {
  loadMetrics,
  loadConversationsSeries: (db: SupabaseClient) => loadConversationsSeries(db, 7),
  loadPipelineDonut,
  loadResponseTime,
  loadActivity,
}
const SOURCES: Record<keyof typeof LOADERS, string[]> = {
  loadMetrics: ['dashboard_metrics'],
  loadConversationsSeries: ['dashboard_message_series'],
  loadPipelineDonut: ['dashboard_open_deals'],
  loadResponseTime: ['dashboard_response_time'],
  loadActivity: ['messages', 'contacts', 'deals', 'broadcasts', 'automation_logs'],
}
const dbWith = (answer: (call: DbCall) => object | undefined) => fakeDb(answer).client as unknown as SupabaseClient

describe('un fallo no se presenta como cero (UI-002)', () => {
  it.each(Object.entries(SOURCES).flatMap(([loader, tables]) => tables.map((table) => [loader, table] as const)))(
    '%s falla si no puede leer %s',
    async (loader, table) => {
      const db = dbWith((call) => (call.table === table ? { data: null, error: { message: 'down' }, count: null } : undefined))
      await expect(LOADERS[loader as keyof typeof LOADERS](db)).rejects.toMatchObject({ message: 'down' })
    },
  )

  it('una cifra que el servidor no devuelve tampoco es un cero', async () => {
    await expect(loadMetrics(dbWith(() => ({ data: null })))).rejects.toThrow()
  })
})

it('las etapas se agrupan por moneda, sin sumar unas con otras (COV-010)', async () => {
  const stage = (id: string, currency: string, deals: number, value: number) => ({ id, name: id, color: null, currency, deals, value })
  const { rings } = await loadPipelineDonut(dbWith(() => ({
    data: [stage('nuevo', 'COP', 1, 400_000), stage('nuevo', 'USD', 2, 100), stage('cierre', 'USD', 1, 50)],
  })))
  expect(rings.map(({ currency, totalValue, stages }) => [currency, totalValue, stages.map((s) => s.dealCount)])).toEqual([
    ['COP', 400_000, [1]],
    ['USD', 150, [2, 1]],
  ])
})
