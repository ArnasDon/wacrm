import { cronAccess } from '@/lib/observability/cron'
import { getHealth } from '@/lib/observability/health'

export const dynamic = 'force-dynamic'

/**
 * Whether this deployment can take traffic: the database answers and has the
 * migrations the code needs. The detail is only for who has the cron secret.
 * Late jobs do not count: restarting the container would not fix them, see
 * /api/health/operations.
 */
export async function GET(request: Request) {
  const { ready, ...detail } = await getHealth()
  return Response.json(
    { status: ready ? 'ok' : 'unavailable', ...(cronAccess(request) === 'allowed' && detail) },
    { status: ready ? 200 : 503, headers: { 'Cache-Control': 'no-store' } },
  )
}
