import { withCron } from '@/lib/observability/cron'

/**
 * The backup runs outside the app and calls this once the copy is uploaded
 * and checked. If it stops calling for a day, it is reported like any other
 * job (OPS-006).
 */
export const GET = withCron('backup', async () => {})
