// ============================================================
// Durable background jobs (contract C-2, migration 078).
//
//   registerHandler('campaign.batch', async (payload, job) => { … })
//   await enqueue('campaign.batch', accountId, { … }, { dedupeKey, runAt })
//   after(() => drainJobs())
//
// Delivery is at least once: a process can die between doing the work and
// saying so. A handler that reaches a customer has to check what is already
// done before repeating it.
// ============================================================
export { enqueue, enqueueMany, isQueueEnabled, queueEnabledAccounts, type NewJob } from './queue'
export { registerHandler } from './registry'
export { drainJobs, type DrainOptions } from './drain'
export {
  PermanentJobError,
  type DrainResult,
  type EnqueueOptions,
  type EnqueueResult,
  type HandlerOptions,
  type JobContext,
  type JobHandler,
} from './types'
