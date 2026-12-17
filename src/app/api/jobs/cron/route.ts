import { drainJobs } from '@/lib/jobs'
import { withCron } from '@/lib/observability/cron'

export const maxDuration = 60

/** Picks up what `after()` did not finish: restarts, retries and delayed jobs. */
export const GET = withCron('jobs', async () => ({ ...(await drainJobs()) }))
