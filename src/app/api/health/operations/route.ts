import { cronAccess } from '@/lib/observability/cron'
import { getHealth } from '@/lib/observability/health'

export const dynamic = 'force-dynamic'

/**
 * For an outside monitor: 503 while something needs attention, such as a
 * stopped scheduler. Which thing, only for who has the cron secret.
 */
export async function GET(request: Request) {
  const { alerts, notices } = await getHealth()
  return Response.json(
    {
      status: alerts.length === 0 ? 'ok' : 'attention',
      ...(cronAccess(request) === 'allowed' && { alerts, notices }),
    },
    { status: alerts.length === 0 ? 200 : 503, headers: { 'Cache-Control': 'no-store' } },
  )
}
