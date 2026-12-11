import type { SupabaseClient } from '@supabase/supabase-js'

export const ENCRYPTED_COLUMNS = [
  { table: 'whatsapp_config', columns: ['access_token', 'verify_token', 'app_secret'] },
  { table: 'ai_configs', columns: ['api_key', 'embeddings_api_key'] },
  { table: 'webhook_endpoints', columns: ['secret'] },
] as const

export type EncryptedTable = {
  table: string
  columns: readonly string[]
}

export const DEFAULT_BATCH_SIZE = 200
export const MAX_BATCH_SIZE = 1000

export type RotationOptions = {
  dryRun: boolean
  batchSize: number
}

export type ParsedRotationArgs =
  | { ok: true; options: RotationOptions }
  | { ok: false; error: string }

export type RotationCounts = {
  scanned: number
  current: number
  rotated: number
  failed: number
  conflicts: number
}

export type RotationFailure = {
  table: string
  id: string
  column: string
}

export type TableRotationResult = {
  table: string
  counts: RotationCounts
  failures: RotationFailure[]
}

export type EncryptedRow = {
  id: string
  accountId: string
  values: ReadonlyMap<string, string>
}

export type ColumnPlan = {
  current: string[]
  stale: string[]
}

export type RotationDeps = {
  db: SupabaseClient
  isStale: (value: string) => boolean
  reencrypt: (value: string) => string
  options: RotationOptions
}

export class RotationQueryError extends Error {
  constructor(table: string, operation: string, reason: string) {
    super(`${operation} on ${table} failed: ${reason}`)
    this.name = 'RotationQueryError'
  }
}

export function parseRotationArgs(argv: readonly string[]): ParsedRotationArgs {
  const options: RotationOptions = { dryRun: false, batchSize: DEFAULT_BATCH_SIZE }
  for (const arg of argv) {
    if (arg === '--dry-run') {
      options.dryRun = true
      continue
    }
    if (arg.startsWith('--batch-size=')) {
      const value = arg.slice('--batch-size='.length)
      const size = /^\d+$/.test(value) ? Number(value) : NaN
      if (!Number.isInteger(size) || size < 1 || size > MAX_BATCH_SIZE) {
        return { ok: false, error: `--batch-size must be an integer from 1 to ${MAX_BATCH_SIZE}` }
      }
      options.batchSize = size
      continue
    }
    return { ok: false, error: `Unknown argument: ${arg}` }
  }
  return { ok: true, options }
}

export function emptyCounts(): RotationCounts {
  return { scanned: 0, current: 0, rotated: 0, failed: 0, conflicts: 0 }
}

export function toEncryptedRow(raw: unknown, columns: readonly string[]): EncryptedRow | null {
  if (typeof raw !== 'object' || raw === null) return null
  const record = new Map<string, unknown>(Object.entries(raw))
  const id = record.get('id')
  const accountId = record.get('account_id')
  if (typeof id !== 'string' || typeof accountId !== 'string') return null
  const values = new Map<string, string>()
  for (const column of columns) {
    const value = record.get(column)
    if (typeof value === 'string' && value !== '') values.set(column, value)
  }
  return { id, accountId, values }
}

export function planRowRotation(
  row: EncryptedRow,
  isStale: (value: string) => boolean,
): ColumnPlan {
  const plan: ColumnPlan = { current: [], stale: [] }
  for (const [column, value] of row.values) {
    if (isStale(value)) plan.stale.push(column)
    else plan.current.push(column)
  }
  return plan
}

export function selectColumns(table: EncryptedTable): string {
  return ['id', 'account_id', ...table.columns].join(', ')
}

export function formatRotationSummary(
  results: readonly TableRotationResult[],
  dryRun: boolean,
): string[] {
  const rotatedLabel = dryRun ? 'would rotate' : 'rotated'
  const lines = results.map(
    ({ table, counts }) =>
      `${table}: scanned ${counts.scanned}, current ${counts.current}, ${rotatedLabel} ${counts.rotated}, failed ${counts.failed}, conflicts ${counts.conflicts}`,
  )
  for (const result of results) {
    for (const failure of result.failures) {
      lines.push(`failed: ${failure.table} row ${failure.id} column ${failure.column}`)
    }
  }
  return lines
}

async function fetchBatch(
  table: EncryptedTable,
  deps: RotationDeps,
  afterId: string | null,
): Promise<unknown[]> {
  const base = deps.db
    .from(table.table)
    .select(selectColumns(table))
    .order('id', { ascending: true })
    .limit(deps.options.batchSize)
  const { data, error } = await (afterId === null ? base : base.gt('id', afterId))
  if (error) throw new RotationQueryError(table.table, 'select', error.code || 'no error code')
  const rows: unknown[] = data ?? []
  return rows
}

async function writeRow(
  table: EncryptedTable,
  deps: RotationDeps,
  row: EncryptedRow,
  patch: Record<string, string>,
): Promise<boolean> {
  let query = deps.db
    .from(table.table)
    .update(patch)
    .eq('id', row.id)
    .eq('account_id', row.accountId)
  for (const column of Object.keys(patch)) {
    query = query.eq(column, row.values.get(column) ?? '')
  }
  const { data, error } = await query.select('id')
  if (error) throw new RotationQueryError(table.table, 'update', error.code || 'no error code')
  return (data ?? []).length > 0
}

async function rotateRow(
  table: EncryptedTable,
  deps: RotationDeps,
  row: EncryptedRow,
  result: TableRotationResult,
): Promise<void> {
  const plan = planRowRotation(row, deps.isStale)
  result.counts.scanned += row.values.size
  result.counts.current += plan.current.length
  const patch: Record<string, string> = {}
  for (const column of plan.stale) {
    try {
      patch[column] = deps.reencrypt(row.values.get(column) ?? '')
    } catch {
      result.counts.failed += 1
      result.failures.push({ table: table.table, id: row.id, column })
    }
  }
  const rotatable = Object.keys(patch).length
  if (rotatable === 0) return
  if (deps.options.dryRun || (await writeRow(table, deps, row, patch))) {
    result.counts.rotated += rotatable
  } else {
    result.counts.conflicts += rotatable
  }
}

export async function rotateTable(
  table: EncryptedTable,
  deps: RotationDeps,
): Promise<TableRotationResult> {
  const result: TableRotationResult = { table: table.table, counts: emptyCounts(), failures: [] }
  let afterId: string | null = null
  for (;;) {
    const batch = await fetchBatch(table, deps, afterId)
    for (const raw of batch) {
      const row = toEncryptedRow(raw, table.columns)
      if (!row) throw new RotationQueryError(table.table, 'select', 'row without id or account_id')
      await rotateRow(table, deps, row, result)
      afterId = row.id
    }
    if (batch.length < deps.options.batchSize) return result
  }
}

export async function rotateAllTables(deps: RotationDeps): Promise<TableRotationResult[]> {
  const results: TableRotationResult[] = []
  for (const table of ENCRYPTED_COLUMNS) {
    results.push(await rotateTable(table, deps))
  }
  return results
}
