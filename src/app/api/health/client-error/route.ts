import { getClientIp } from '@/lib/http/client-ip'
import { countError } from '@/lib/observability/errors'
import { log } from '@/lib/observability/log'
import { normalizePath } from '@/lib/observability/redact'
import { checkRateLimit } from '@/lib/rate-limit'

const MAX_BODY = 4_000

const text = (value: unknown, max: number) => (typeof value === 'string' ? value.slice(0, max) : undefined)

/**
 * Receives the errors of the browser (OBS-005). It works without a session,
 * because the screen that breaks can be the login, so what arrives is only
 * written down, shortened and without quoted text: a parse error quotes what
 * it was reading. Always 204: nobody on the other side acts on the answer.
 */
export async function POST(request: Request) {
  const done = new Response(null, { status: 204 })
  const limits = [
    checkRateLimit(`clientError:${getClientIp(request)}`, { limit: 20, windowMs: 60_000 }),
    checkRateLimit('clientError:all', { limit: 200, windowMs: 60_000 }),
  ]
  if (limits.some((limit) => !limit.success)) return done
  if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY) return done

  const raw = await request.text().catch(() => '')
  if (raw.length > MAX_BODY) return done
  let body: Record<string, unknown> | null = null
  try {
    body = JSON.parse(raw)
  } catch {
    return done
  }
  if (!body || typeof body !== 'object') return done

  const screenBroke = body.kind === 'screen'
  log.error('browser.error', {
    kind: screenBroke ? 'screen' : 'script',
    path: normalizePath(text(body.path, 200) ?? ''),
    name: text(body.name, 60),
    detail: text(body.message, 300)?.replace(/(["'`«]).*["'`»]/g, '$1…'),
    digest: /^[\w-]{1,64}$/.exec(text(body.digest, 64) ?? '')?.[0],
    at: /\/_next\/static\/[\w/.~-]+:\d+:\d+/.exec(text(body.stack, 2_000) ?? '')?.[0],
  })
  // A script error rarely stops anyone; a broken screen always does.
  if (screenBroke) countError('browser')
  return done
}
