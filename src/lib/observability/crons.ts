/**
 * The scheduled jobs of an installation. It is what the alerts compare the
 * heartbeats with and what docs/operations/tareas-programadas.md lists;
 * crons.test.ts fails if a route is missing here.
 */
export interface CronJob {
  name: string
  path: string
  method: 'GET' | 'POST'
  /** Cron expression, UTC. */
  schedule: string
  /** Minutes without running before it counts as stopped. */
  lateAfterMinutes: number
  /** Failed runs in a row before it raises an alert. */
  alertAfterFailures: number
  /** Runs outside the app and may not exist: watched from its first report. */
  external?: true
}

const everyMinute = { schedule: '* * * * *', lateAfterMinutes: 4, alertAfterFailures: 3 }
const daily = { lateAfterMinutes: 26 * 60, alertAfterFailures: 1 }

export const CRONS: readonly CronJob[] = [
  { name: 'jobs', path: '/api/jobs/cron', method: 'GET', ...everyMinute },
  { name: 'automations', path: '/api/automations/cron', method: 'GET', ...everyMinute },
  { name: 'calls', path: '/api/calls/cron', method: 'POST', ...everyMinute },
  { name: 'ai-summary', path: '/api/ai/summary/cron', method: 'GET', ...everyMinute },
  { name: 'flows', path: '/api/flows/cron', method: 'GET', schedule: '*/5 * * * *', lateAfterMinutes: 15, alertAfterFailures: 2 },
  { name: 'ads-sync', path: '/api/ads/sync', method: 'GET', schedule: '0 9 * * *', ...daily },
  { name: 'maintenance', path: '/api/maintenance/cron', method: 'GET', schedule: '30 8 * * *', ...daily },
  { name: 'backup', path: '/api/backup/cron', method: 'GET', schedule: '0 6 * * *', ...daily, external: true },
]
