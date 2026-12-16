import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>

const h = vi.hoisted(() => ({
  steps: [] as Row[],
  insertedSteps: [] as Row[],
  deletedCopies: [] as Row[],
  stepsInsertError: null as { message: string } | null,
}))

vi.mock('@/lib/auth/account', () => ({
  requireRole: async () => ({ accountId: 'acct-1', userId: 'user-1' }),
  toErrorResponse: () => Response.json({ error: 'refused' }, { status: 403 }),
}))

vi.mock('@/lib/automations/admin-client', () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      const filters: Row = {}
      let type = 'select'
      const answer = () => {
        if (type === 'delete') {
          h.deletedCopies.push(filters)
          return { data: null, error: null }
        }
        if (table === 'automation_steps') {
          return type === 'insert'
            ? { data: null, error: h.stepsInsertError }
            : { data: h.steps, error: null }
        }
        return {
          data: type === 'insert' ? { id: 'copy-1' } : { id: 'auto-1', name: 'Welcome' },
          error: null,
        }
      }
      const query = {
        select: () => query,
        order: () => query,
        insert: (rows: Row | Row[]) => {
          type = 'insert'
          if (table === 'automation_steps') h.insertedSteps = rows as Row[]
          return query
        },
        delete: () => {
          type = 'delete'
          return query
        },
        eq: (column: string, value: unknown) => {
          filters[column] = value
          return query
        },
        maybeSingle: async () => answer(),
        single: async () => answer(),
        then: (resolve: (value: unknown) => unknown) => Promise.resolve(answer()).then(resolve),
      }
      return query
    },
  }),
}))

import { POST } from './route'

const FIRST = '00000000-0000-4000-8000-000000000001'
const CONDITION = '00000000-0000-4000-8000-000000000002'
const INNER = '00000000-0000-4000-8000-000000000003'

const step = (id: string, position: number, parent: string | null = null, type = 'send_message'): Row => ({
  id,
  automation_id: 'auto-1',
  parent_step_id: parent,
  branch: parent ? 'yes' : null,
  step_type: type,
  step_config: { text: id },
  position,
})

const duplicate = () =>
  POST(new Request('https://app.test', { method: 'POST' }), { params: Promise.resolve({ id: 'auto-1' }) })

beforeEach(() => {
  h.steps = [
    step(INNER, 0, CONDITION),
    step(FIRST, 0),
    step(CONDITION, 1, null, 'condition'),
  ]
  h.insertedSteps = []
  h.deletedCopies = []
  h.stepsInsertError = null
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('POST /api/automations/[id]/duplicate', () => {
  it('adds every condition before the steps inside it', async () => {
    const response = await duplicate()

    expect(response.status).toBe(201)
    const names = h.insertedSteps.map((row) => (row.step_config as Row).text)
    expect(names).toEqual([FIRST, CONDITION, INNER])
    const [, condition, inner] = h.insertedSteps
    expect(inner.parent_step_id).toBe(condition.id)
  })

  it('gives the copied steps their own ids', async () => {
    await duplicate()

    const originalIds = h.steps.map((row) => row.id)
    for (const row of h.insertedSteps) {
      expect(originalIds).not.toContain(row.id)
      expect(row.automation_id).toBe('copy-1')
    }
  })

  it('removes the copy and hides the database error when the steps cannot be added', async () => {
    h.stepsInsertError = { message: 'parent step does not exist' }

    const response = await duplicate()

    expect(response.status).toBe(500)
    expect(JSON.stringify(await response.json())).not.toContain('parent step')
    expect(h.deletedCopies).toEqual([{ id: 'copy-1', account_id: 'acct-1' }])
  })
})
