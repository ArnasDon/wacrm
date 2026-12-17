import { withCron } from '@/lib/observability/cron'
import { purgeTechnicalRecords } from '@/lib/observability/retention'

export const maxDuration = 60

/** Daily: deletes technical records past their term. See retention.ts. */
export const GET = withCron('maintenance', () => purgeTechnicalRecords())
