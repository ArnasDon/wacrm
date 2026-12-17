import { drainJobs, PermanentJobError, queueEnabledAccounts, registerHandler, type JobContext } from '@/lib/jobs'
import { runReserved } from '@/lib/jobs/drain'
import { insertJobs, type ClaimedJob, type NewJob } from '@/lib/jobs/queue'
import { log, withLogContext } from '@/lib/observability/log'
import {
  attendMessage,
  processChanges,
  processUnit,
  resolveDelivery,
  storeMessage,
  TURN_JOB,
  unitsOf,
  wamidOf,
  type AccountChange,
  type DeliveryUnit,
  type InboundTurn,
  type MessageUnit,
  type ProcessWebhookOptions,
  type WhatsAppWebhookEntry,
} from './webhook-processing'
import { resolveSender } from './sender-contact'

// ============================================================
// Between Meta's delivery and its 200: what arrived is written down first,
// so a restart or a database failure afterwards delays it but does not lose
// it.
//
//   Queue off (default): each account gets one receipt for the delivery,
//   which is then processed here exactly as `processWebhook` does. The
//   receipt only matters if that does not finish: the queue repeats it, and
//   as with a repeated delivery from Meta, messages already stored are left
//   alone.
//
//   Queue on: each message, status and call becomes its own job. Storing a
//   message and attending it are separate jobs, so a slow AI never keeps
//   another customer's message out of the inbox.
// ============================================================

const RECEIPT_JOB = 'whatsapp.delivery'
const MESSAGE_JOB = 'whatsapp.message'
const STATUS_JOB = 'whatsapp.status'
const CALL_JOB = 'whatsapp.call'
const TEMPLATE_JOB = 'whatsapp.template'
/** What puts something on the screen. It goes before anything that answers. */
const INTAKE_JOBS = [MESSAGE_JOB, STATUS_JOB, CALL_JOB, TEMPLATE_JOB]

export interface ReceivedDelivery {
  /** False: nothing was saved. Meta must not get a 200, so that it repeats it. */
  accepted: boolean
  /** The rest of the work, for `after()`. */
  work: () => Promise<void>
}

export async function receiveDelivery(
  body: { entry?: WhatsAppWebhookEntry[] },
  options: ProcessWebhookOptions = {},
): Promise<ReceivedDelivery> {
  const { changes, error } = await resolveDelivery(body, options)
  if (error) return { accepted: false, work: async () => {} }
  if (changes.length === 0) return { accepted: true, work: async () => {} }

  let written: { receipts: ClaimedJob[]; queued: boolean }
  try {
    written = await writeDown(changes)
  } catch (error) {
    if (!isRefusal(error)) {
      log.error('webhook.not_saved', { error })
      return { accepted: false, work: async () => {} }
    }
    // Repeating the delivery would not help: do without the net.
    log.error('webhook.queue_unavailable', { error })
    return { accepted: true, work: async () => void (await processChanges(changes)) }
  }

  return {
    accepted: true,
    work: async () => {
      for (const receipt of written.receipts) await runReserved(receipt)
      try {
        if (written.queued) await drainJobs({ kinds: INTAKE_JOBS })
        await drainJobs()
      } catch (error) {
        // What is pending stays written down for the cron.
        log.error('jobs.drain_failed', { error })
      }
    },
  }
}

/** Saves the delivery and returns the receipts to process here and now. */
async function writeDown(changes: AccountChange[]): Promise<{ receipts: ClaimedJob[]; queued: boolean }> {
  const queued = await queueEnabledAccounts(changes.map((item) => item.accountId))
  const direct = new Map<string, AccountChange[]>()
  const jobs: Array<NewJob & { reserved?: boolean }> = []
  for (const item of changes) {
    if (queued.has(item.accountId)) {
      jobs.push(...jobsFor(item))
      continue
    }
    const own = direct.get(item.accountId)
    if (own) own.push(item)
    else direct.set(item.accountId, [item])
  }
  for (const [accountId, payload] of direct) {
    jobs.push({ kind: RECEIPT_JOB, accountId, payload, reserved: true })
  }
  const rows = await insertJobs(jobs)
  return {
    receipts: rows.filter((row): row is ClaimedJob => row?.kind === RECEIPT_JOB),
    queued: queued.size > 0,
  }
}

function jobsFor(item: AccountChange): NewJob[] {
  const { accountId } = item
  const jobs: NewJob[] = []
  const statuses: DeliveryUnit[] = []
  for (const unit of unitsOf(item)) {
    if (unit.type === 'status') {
      statuses.push(unit)
    } else if (unit.type === 'call') {
      jobs.push({ kind: CALL_JOB, accountId, payload: unit, orderKey: unit.callId })
    } else if (unit.type === 'template') {
      jobs.push({ kind: TEMPLATE_JOB, accountId, payload: unit, orderKey: 'templates' })
    } else {
      const sender = resolveSender(accountId, unit.message, unit.contact)
      jobs.push({
        kind: MESSAGE_JOB,
        accountId,
        payload: unit,
        orderKey: sender.phone || sender.userId || unit.message.id,
        dedupeKey: unit.message.id,
      })
    }
  }
  // Their order does not matter (migration 075), and a campaign brings
  // hundreds: one job for all of them.
  if (statuses.length > 0) jobs.push({ kind: STATUS_JOB, accountId, payload: statuses })
  return jobs
}

/**
 * True when the database understood the request and turned it down: the queue
 * is not installed (migration 078) or the data will never fit. Anything else
 * is an outage.
 */
function isRefusal(error: unknown): boolean {
  const code = String((error as { code?: unknown } | null)?.code ?? '')
  return /^(22|23|42)|^PGRST20/.test(code)
}

/** Repeating a value the database rejects gives the same answer. */
async function unlessRejected<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (error) {
    const code = String((error as { code?: unknown } | null)?.code ?? '')
    if (error instanceof RangeError || /^22|^2350[24]$|^23514$/.test(code)) {
      log.error('message.rejected', { error })
      throw new PermanentJobError(code || 'invalid_data')
    }
    throw error
  }
}

const SECOND = 1000
const MINUTE = 60 * SECOND

registerHandler<AccountChange[]>(
  RECEIPT_JOB,
  async (changes) => {
    if (!(await processChanges(changes))) throw new Error('Part of the delivery was not saved')
  },
  // One at a time per account: it is the same order the messages came in.
  { concurrency: 8, perAccount: 1, timeoutMs: 15 * MINUTE },
)

registerHandler<MessageUnit>(
  MESSAGE_JOB,
  (unit, job) =>
    withLogContext({ wamid: unit.message.id }, () =>
      unlessRejected(async () => void (await storeMessage(job.accountId, unit, job))),
    ),
  {
    concurrency: 8,
    perAccount: 4,
    maxAttempts: 6,
    // About twenty minutes: meanwhile this customer's next messages wait.
    backoffMs: [5 * SECOND, 15 * SECOND, MINUTE, 5 * MINUTE, 15 * MINUTE],
  },
)

registerHandler<InboundTurn>(
  TURN_JOB,
  (turn, job) =>
    withLogContext({ wamid: turn.message.id, conversationId: turn.conversationId }, async () => {
      const automations: Promise<void>[] = []
      try {
        await attendMessage(job.accountId, turn, automations, job)
      } finally {
        // Until they end, the chat's next message waits and a shutdown holds.
        await Promise.all(automations)
      }
    }),
  { concurrency: 16, perAccount: 6, maxAttempts: 4, timeoutMs: 15 * MINUTE },
)

async function eachUnit(units: Array<Exclude<DeliveryUnit, MessageUnit>>, job: JobContext) {
  let failure: { error: unknown } | undefined
  for (const unit of units) {
    await withLogContext({ wamid: wamidOf(unit) }, async () => {
      try {
        await processUnit(job.accountId, unit, job)
      } catch (error) {
        log.warn(`${unit.type}.failed`, { error })
        failure ??= { error }
      }
    })
  }
  if (failure) throw failure.error
}

type SafeUnit = Exclude<DeliveryUnit, MessageUnit>
registerHandler<SafeUnit[]>(STATUS_JOB, eachUnit, { concurrency: 4, perAccount: 2 })
registerHandler<SafeUnit>(TEMPLATE_JOB, (unit, job) => eachUnit([unit], job), { concurrency: 2, perAccount: 1 })
registerHandler<SafeUnit>(CALL_JOB, (unit, job) => eachUnit([unit], job), {
  concurrency: 8,
  perAccount: 4,
  // A phone rings for less than a minute.
  backoffMs: [SECOND, 5 * SECOND, 30 * SECOND, 2 * MINUTE],
})
