import { supabaseAdmin } from '@/lib/supabase/admin'
import { CRONS } from './crons'
import { checkEnv } from './env'
import { recentErrors } from './errors'
import { compareSchema, type SchemaReport } from './schema'

// ============================================================
// State of the installation: what /api/health answers, what the watcher
// alerts about and what the operator sees. One database read, shared.
// ============================================================

interface Heartbeat {
  name: string
  last_run_at: string
  last_ok_at: string | null
  consecutive_failures: number
  processed: number
  failed: number
  oldest_pending_at: string | null
}
interface Backlog {
  count: number
  oldest: string | null
}
export interface Snapshot {
  now: string
  schema: string[]
  crons: Heartbeat[]
  compat_bridge_open: boolean
  waits_due: Backlog
  summaries_due: Backlog
}

export interface Alert {
  /** Stable: tells a new problem from one already reported. */
  code: string
  detail: string
}

export interface Health {
  /** Whether this process can serve: the database answers and has what the code needs. */
  ready: boolean
  alerts: Alert[]
  /** Known and not urgent. */
  notices: Alert[]
  schema: SchemaReport | null
  snapshot: Snapshot | null
}

const STUCK_MINUTES = 5
const QUERY_MS = 5_000
const CACHE_MS = 5_000

const minutesSince = (from: string, now: string) => Math.floor((Date.parse(now) - Date.parse(from)) / 60_000)

export function evaluate(
  snapshot: Snapshot,
  { uptimeMinutes, schema = compareSchema(snapshot.schema), errors = { browser: 0, server: 0 } }: {
    uptimeMinutes: number
    schema?: SchemaReport
    errors?: { browser: number; server: number }
  },
): Health {
  const alerts: Alert[] = []
  const notices: Alert[] = []
  const beats = new Map(snapshot.crons.map((beat) => [beat.name, beat]))

  if (schema.missing.length > 0) {
    alerts.push({ code: 'schema_missing', detail: `migrations not applied: ${schema.missing.join(', ')}` })
  }
  for (const cron of CRONS) {
    const beat = beats.get(cron.name)
    if (!beat && cron.external) {
      notices.push({ code: `never_reported:${cron.name}`, detail: 'nothing is watching it yet; see docs/operations' })
      continue
    }
    // Never seen: give a new installation the time of one whole turn.
    const silent = beat ? minutesSince(beat.last_run_at, snapshot.now) : uptimeMinutes
    if (silent >= cron.lateAfterMinutes) {
      alerts.push({
        code: `cron_stopped:${cron.name}`,
        detail: beat ? `last run ${silent} minutes ago` : 'has never run',
      })
    } else if (beat && beat.consecutive_failures >= cron.alertAfterFailures) {
      alerts.push({ code: `cron_failing:${cron.name}`, detail: `${beat.consecutive_failures} failed runs in a row` })
    }
  }

  const queues: Array<[string, string | null | undefined]> = [
    ['automations', snapshot.waits_due.oldest],
    ['ai-summary', snapshot.summaries_due.oldest],
    ['jobs', beats.get('jobs')?.oldest_pending_at],
  ]
  for (const [name, oldest] of queues) {
    if (oldest && minutesSince(oldest, snapshot.now) >= STUCK_MINUTES) {
      alerts.push({ code: `queue_stuck:${name}`, detail: `oldest job due ${minutesSince(oldest, snapshot.now)} minutes ago` })
    }
  }
  if (errors.browser > 0) alerts.push({ code: 'browser_errors', detail: `${errors.browser} broken screens in 5 minutes` })
  if (errors.server > 0) alerts.push({ code: 'server_errors', detail: `${errors.server} unhandled errors in 5 minutes` })

  if (snapshot.compat_bridge_open) {
    notices.push({
      code: 'compat_bridge_open',
      detail: 'members can read encrypted credentials until docs/deploy/wacrm-next-4-compat-close.sql is applied',
    })
  }
  if (schema.pendingAfterDeploy.length > 0) {
    notices.push({ code: 'schema_pending', detail: `to apply after deploying: ${schema.pendingAfterDeploy.join(', ')}` })
  }
  return { ready: schema.missing.length === 0, alerts, notices, schema, snapshot }
}

async function readHealth(): Promise<Health> {
  const unavailable = (code: string, detail: string): Health =>
    ({ ready: false, alerts: [{ code, detail }], notices: [], schema: null, snapshot: null })
  try {
    const { data, error } = await supabaseAdmin().rpc('operations_snapshot').abortSignal(AbortSignal.timeout(QUERY_MS))
    // The function arrives with 081: without it the schema is older than that.
    if (error?.code === 'PGRST202') return unavailable('schema_missing', 'operations_snapshot does not exist: apply 081')
    if (error) return unavailable('database_unavailable', error.code || 'no answer')
    const health = evaluate(data as Snapshot, { uptimeMinutes: Math.floor(process.uptime() / 60), errors: recentErrors() })
    for (const warning of checkEnv().warnings) health.notices.push({ code: `env:${warning.split(':')[0]}`, detail: warning })
    return health
  } catch {
    return unavailable('database_unavailable', 'no answer')
  }
}

let cached: { at: number; health: Promise<Health> } | null = null

/** Shared for a few seconds: the public route must not multiply queries. */
export function getHealth(): Promise<Health> {
  if (!cached || Date.now() - cached.at > CACHE_MS) cached = { at: Date.now(), health: readHealth() }
  return cached.health
}
