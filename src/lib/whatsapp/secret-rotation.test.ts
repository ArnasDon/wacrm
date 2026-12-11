import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_BATCH_SIZE,
  ENCRYPTED_COLUMNS,
  RotationQueryError,
  formatRotationSummary,
  parseRotationArgs,
  planRowRotation,
  rotateTable,
  selectColumns,
  toEncryptedRow,
  type RotationDeps,
} from './secret-rotation'

type Row = Record<string, string | null>

type Filter = { column: string; op: 'eq' | 'gt'; value: string }

function createFakeDb(tables: Record<string, Row[]>, options: { failSelect?: boolean } = {}) {
  const updates: { table: string; filters: Filter[]; patch: Row }[] = []
  const selectedColumns: string[] = []

  function matches(row: Row, filters: Filter[]) {
    return filters.every(({ column, op, value }) => {
      const cell = row[column]
      if (typeof cell !== 'string') return false
      return op === 'eq' ? cell === value : cell > value
    })
  }

  function from(table: string) {
    const rows = tables[table] ?? []
    const filters: Filter[] = []
    let limit = Infinity
    let patch: Row | null = null

    const builder = {
      select(columns: string) {
        if (!patch) selectedColumns.push(columns)
        return builder
      },
      order() {
        return builder
      },
      limit(n: number) {
        limit = n
        return builder
      },
      gt(column: string, value: string) {
        filters.push({ column, op: 'gt', value })
        return builder
      },
      eq(column: string, value: string) {
        filters.push({ column, op: 'eq', value })
        return builder
      },
      update(next: Row) {
        patch = next
        return builder
      },
      then(resolve: (result: { data: Row[] | null; error: { code: string } | null }) => void) {
        if (patch) {
          const hit = rows.filter((row) => matches(row, filters))
          for (const row of hit) Object.assign(row, patch)
          updates.push({ table, filters: [...filters], patch })
          resolve({ data: hit.map((row) => ({ id: row.id })), error: null })
          return
        }
        if (options.failSelect) {
          resolve({ data: null, error: { code: '42501' } })
          return
        }
        const sorted = [...rows].sort((a, b) => String(a.id).localeCompare(String(b.id)))
        resolve({ data: sorted.filter((row) => matches(row, filters)).slice(0, limit), error: null })
      },
    }
    return builder
  }

  const db = { from } as unknown as SupabaseClient
  return { db, updates, selectedColumns }
}

const isStale = (value: string) => !value.startsWith('new:')
const reencrypt = (value: string) => {
  if (value.startsWith('broken')) throw new Error('cannot decrypt')
  return `new:${value}`
}

function deps(db: SupabaseClient, overrides: Partial<RotationDeps['options']> = {}): RotationDeps {
  return {
    db,
    isStale,
    reencrypt,
    options: { dryRun: false, batchSize: 2, ...overrides },
  }
}

const whatsappTable = ENCRYPTED_COLUMNS[0]

function whatsappRows(): Row[] {
  return [
    { id: 'a', account_id: 'acc-1', access_token: 'old-a', verify_token: null },
    { id: 'b', account_id: 'acc-2', access_token: 'new:b', verify_token: 'old-vb' },
    { id: 'c', account_id: 'acc-3', access_token: 'broken-c', verify_token: 'new:vc' },
  ]
}

describe('parseRotationArgs', () => {
  it('defaults to a real run with the default batch size', () => {
    expect(parseRotationArgs([])).toEqual({
      ok: true,
      options: { dryRun: false, batchSize: DEFAULT_BATCH_SIZE },
    })
  })

  it('reads --dry-run and --batch-size', () => {
    expect(parseRotationArgs(['--dry-run', '--batch-size=50'])).toEqual({
      ok: true,
      options: { dryRun: true, batchSize: 50 },
    })
  })

  it('rejects a batch size out of range or not an integer', () => {
    for (const arg of ['--batch-size=0', '--batch-size=1001', '--batch-size=2.5', '--batch-size=']) {
      expect(parseRotationArgs([arg]).ok).toBe(false)
    }
  })

  it('rejects unknown arguments', () => {
    expect(parseRotationArgs(['--force'])).toEqual({ ok: false, error: 'Unknown argument: --force' })
  })
})

describe('planning', () => {
  it('covers every encrypted column the app writes', () => {
    expect(ENCRYPTED_COLUMNS.map(({ table, columns }) => `${table}:${columns.join(',')}`)).toEqual([
      'whatsapp_config:access_token,verify_token,app_secret',
      'ai_configs:api_key,embeddings_api_key',
      'webhook_endpoints:secret',
    ])
  })

  it('selects the id, the account and the encrypted columns only', () => {
    expect(selectColumns(whatsappTable)).toBe('id, account_id, access_token, verify_token, app_secret')
  })

  it('ignores null and empty columns when reading a row', () => {
    const row = toEncryptedRow(
      { id: 'a', account_id: 'acc', access_token: 'x', verify_token: null },
      whatsappTable.columns,
    )
    expect(row && [...row.values.keys()]).toEqual(['access_token'])
    expect(toEncryptedRow({ id: 'a', access_token: 'x' }, whatsappTable.columns)).toBeNull()
    expect(toEncryptedRow(null, whatsappTable.columns)).toBeNull()
  })

  it('splits a row into current and stale columns', () => {
    const row = toEncryptedRow(
      { id: 'a', account_id: 'acc', access_token: 'new:x', verify_token: 'old' },
      whatsappTable.columns,
    )
    expect(row && planRowRotation(row, isStale)).toEqual({
      current: ['access_token'],
      stale: ['verify_token'],
    })
  })

  it('formats counts and failures without values', () => {
    const lines = formatRotationSummary(
      [
        {
          table: 'whatsapp_config',
          counts: { scanned: 4, current: 1, rotated: 2, failed: 1, conflicts: 0 },
          failures: [{ table: 'whatsapp_config', id: 'c', column: 'access_token' }],
        },
      ],
      true,
    )
    expect(lines).toEqual([
      'whatsapp_config: scanned 4, current 1, would rotate 2, failed 1, conflicts 0',
      'failed: whatsapp_config row c column access_token',
    ])
  })
})

describe('rotateTable', () => {
  it('re-encrypts stale values across batches and scopes each write by id and account', async () => {
    const tables = { whatsapp_config: whatsappRows() }
    const fake = createFakeDb(tables)

    const result = await rotateTable(whatsappTable, deps(fake.db))

    expect(result.counts).toEqual({ scanned: 5, current: 2, rotated: 2, failed: 1, conflicts: 0 })
    expect(result.failures).toEqual([{ table: 'whatsapp_config', id: 'c', column: 'access_token' }])
    expect(tables.whatsapp_config.map((row) => [row.access_token, row.verify_token])).toEqual([
      ['new:old-a', null],
      ['new:b', 'new:old-vb'],
      ['broken-c', 'new:vc'],
    ])
    for (const update of fake.updates) {
      expect(update.filters.map(({ column }) => column)).toEqual(
        expect.arrayContaining(['id', 'account_id']),
      )
    }
    expect(fake.updates[0].filters).toContainEqual({ column: 'account_id', op: 'eq', value: 'acc-1' })
  })

  it('writes nothing on a dry run but still reports what would change', async () => {
    const tables = { whatsapp_config: whatsappRows() }
    const fake = createFakeDb(tables)

    const result = await rotateTable(whatsappTable, deps(fake.db, { dryRun: true }))

    expect(result.counts.rotated).toBe(2)
    expect(result.counts.failed).toBe(1)
    expect(fake.updates).toEqual([])
    expect(tables.whatsapp_config).toEqual(whatsappRows())
  })

  it('counts a conflict when the value changed between read and write', async () => {
    const tables = { whatsapp_config: [{ id: 'a', account_id: 'acc-1', access_token: 'old-a', verify_token: null }] }
    const fake = createFakeDb(tables)
    const racing: RotationDeps = {
      ...deps(fake.db),
      reencrypt: (value) => {
        tables.whatsapp_config[0].access_token = 'new:saved-by-user'
        return `new:${value}`
      },
    }

    const result = await rotateTable(whatsappTable, racing)

    expect(result.counts.conflicts).toBe(1)
    expect(result.counts.rotated).toBe(0)
    expect(tables.whatsapp_config[0].access_token).toBe('new:saved-by-user')
  })

  it('stops with an error code, not row data, when a read fails', async () => {
    const fake = createFakeDb({ whatsapp_config: whatsappRows() }, { failSelect: true })

    await expect(rotateTable(whatsappTable, deps(fake.db))).rejects.toThrow(
      new RotationQueryError('whatsapp_config', 'select', '42501'),
    )
  })
})
