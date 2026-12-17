import { randomUUID } from 'node:crypto'
import { secretsMatch } from '@/lib/whatsapp/encryption'
import { log, withLogContext } from './log'

// ============================================================
// `withCron` — the single shape of a scheduled route (contract C-3).
//
//   export const GET = withCron('automations', async () => {
//     const { processed, failed } = await resumeDueWaits()
//     return { processed, failed }
//   })
//
// It checks the shared secret, answers 500 when any job failed and leaves a
// log line per run. The rest of the result is returned as the body, so it
// must hold counts, never customer data.
// ============================================================

export interface CronResult {
  processed?: number
  /** Anything above zero answers 500. Retries already scheduled do not count. */
  failed?: number
  /** When the oldest job still waiting was due: tells a stuck queue from an idle one. */
  oldestPendingAt?: string | null
  [detail: string]: unknown
}

const NO_STORE = { 'Cache-Control': 'no-store' }

export function cronAccess(request: Request): 'allowed' | 'denied' | 'not_configured' {
  const secret = process.env.AUTOMATION_CRON_SECRET
  if (!secret) return 'not_configured'
  return secretsMatch(request.headers.get('x-cron-secret') ?? '', secret) ? 'allowed' : 'denied'
}

export function withCron(
  name: string,
  fn: (request: Request) => Promise<CronResult | void>
): (request: Request) => Promise<Response> {
  return async (request) => {
    const access = cronAccess(request)
    if (access !== 'allowed') {
      return access === 'denied'
        ? Response.json({ error: 'Unauthorized' }, { status: 401, headers: NO_STORE })
        : Response.json({ error: 'cron not configured' }, { status: 503, headers: NO_STORE })
    }

    return withLogContext({ cron: name, requestId: randomUUID() }, async () => {
      const startedAt = Date.now()
      let result: CronResult = {}
      let error: unknown
      try {
        result = (await fn(request)) ?? {}
      } catch (thrown) {
        error = thrown ?? new Error('unknown')
      }
      const failed = result.failed ?? 0
      const ok = !error && failed === 0
      const summary = {
        processed: result.processed ?? 0,
        failed,
        duration_ms: Date.now() - startedAt,
      }
      if (ok) log.event('cron.finished', summary)
      else log.error('cron.failed', { ...summary, error })

      if (error) {
        return Response.json({ error: 'Job failed' }, { status: 500, headers: NO_STORE })
      }
      return Response.json(ok ? result : { error: 'Some jobs failed', ...result }, {
        status: ok ? 200 : 500,
        headers: NO_STORE,
      })
    })
  }
}
