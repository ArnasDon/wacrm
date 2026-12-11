import type { SupabaseClient } from '@supabase/supabase-js'

export const DATABASE_PROBE_TIMEOUT_MS = 2_000
export const DATABASE_PROBE_CACHE_MS = 5_000

export type DatabaseStatus = 'ok' | 'unreachable'

export interface HealthReport {
  status: 'ok' | 'degraded'
  version: string
  checks: { database: DatabaseStatus }
}

export async function probeDatabase(
  getClient: () => SupabaseClient,
  timeoutMs: number = DATABASE_PROBE_TIMEOUT_MS,
): Promise<DatabaseStatus> {
  try {
    const { error } = await getClient()
      .from('accounts')
      .select('id', { head: true })
      .limit(1)
      .abortSignal(AbortSignal.timeout(timeoutMs))
    return error ? 'unreachable' : 'ok'
  } catch {
    return 'unreachable'
  }
}

export function cacheProbe(
  probe: () => Promise<DatabaseStatus>,
  ttlMs: number,
  now: () => number = Date.now,
): () => Promise<DatabaseStatus> {
  let cached: { status: DatabaseStatus; expiresAt: number } | null = null
  let inFlight: Promise<DatabaseStatus> | null = null

  return () => {
    if (cached && cached.expiresAt > now()) return Promise.resolve(cached.status)
    inFlight ??= probe()
      .then((status) => {
        cached = { status, expiresAt: now() + ttlMs }
        return status
      })
      .finally(() => {
        inFlight = null
      })
    return inFlight
  }
}

export function buildHealthReport(version: string, database: DatabaseStatus): HealthReport {
  return {
    status: database === 'ok' ? 'ok' : 'degraded',
    version,
    checks: { database },
  }
}
