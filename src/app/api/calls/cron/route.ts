import { drainCallJobs } from '@/lib/calls/jobs'
import { withCron } from '@/lib/observability/cron'

export const maxDuration = 60

export const POST = withCron('calls', async () => {
  await drainCallJobs()
})
