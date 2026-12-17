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
const TABLES: Record<keyof typeof LOADERS, string[]> = {
  loadMetrics: ['conversations', 'contacts', 'deals', 'messages'],
  loadConversationsSeries: ['messages'],
  loadPipelineDonut: ['pipeline_stages', 'deals'],
  loadResponseTime: ['messages'],
  loadActivity: ['messages', 'contacts', 'deals', 'broadcasts', 'automation_logs'],
}
const dbWith = (answer: (call: DbCall) => object | undefined) => fakeDb(answer).client as unknown as SupabaseClient

describe('un fallo no se presenta como cero (UI-002)', () => {
  it.each(Object.entries(TABLES).flatMap(([loader, tables]) => tables.map((table) => [loader, table] as const)))(
    '%s falla si no puede leer %s',
    async (loader, table) => {
      const db = dbWith((call) => (call.table === table ? { data: null, error: { message: 'down' }, count: null } : undefined))
      await expect(LOADERS[loader as keyof typeof LOADERS](db)).rejects.toMatchObject({ message: 'down' })
    },
  )

  it('una cuenta que el servidor no devuelve tampoco es un cero', async () => {
    await expect(loadMetrics(dbWith((call) => (call.table === 'contacts' ? { count: null } : undefined)))).rejects.toThrow()
  })

  it('una empresa vacía sí muestra ceros', async () => {
    await expect(loadMetrics(dbWith(() => undefined))).resolves.toMatchObject({ openDealsCount: 0, newContactsToday: { current: 0 } })
  })
})
