import { vi } from 'vitest'

export interface RecordedQuery {
  table: string
  calls: Array<[method: string, ...args: unknown[]]>
}

/**
 * A chainable stand-in for the service-role client. Every query is recorded
 * with its filters, so a test can assert the tenant and state conditions of a
 * write. What those conditions do is covered by supabase/tests/calls.sql.
 */
export function fakeDb(
  answer: (query: RecordedQuery) => unknown = () => null,
  rpc: (name: string, args: Record<string, unknown>) => unknown = () => null,
) {
  const queries: RecordedQuery[] = []
  const from = (table: string) => {
    const query: RecordedQuery = { table, calls: [] }
    queries.push(query)
    const chain: object = new Proxy({}, {
      get(_target, method: string) {
        if (method === 'then') {
          return (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) =>
            Promise.resolve({ data: answer(query), error: null }).then(resolve, reject)
        }
        return (...args: unknown[]) => { query.calls.push([method, ...args]); return chain }
      },
    })
    return chain
  }
  const call = vi.fn((name: string, args: Record<string, unknown>) => {
    const result = Promise.resolve({ data: rpc(name, args), error: null })
    return result
  })
  return { client: { from, rpc: call } as never, queries, rpc: call }
}

export const has = (query: RecordedQuery, ...call: [string, ...unknown[]]) =>
  query.calls.some((entry) => JSON.stringify(entry) === JSON.stringify(call))

export const writes = (queries: RecordedQuery[], table: string) =>
  queries.filter((query) => query.table === table && query.calls.some(([method]) => ['update', 'insert', 'upsert'].includes(method)))
