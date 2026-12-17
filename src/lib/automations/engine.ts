import type {
  Automation,
  AutomationLogStepResult,
  AutomationStep,
  AutomationTriggerType,
  ConditionStepConfig,
  KeywordMatchTriggerConfig,
  InteractiveReplyTriggerConfig,
  TagTriggerConfig,
  SendMessageStepConfig,
  SendButtonsStepConfig,
  SendListStepConfig,
  SendTemplateStepConfig,
  SendWebhookStepConfig,
  TagStepConfig,
  UpdateContactFieldStepConfig,
  WaitStepConfig,
  CreateDealStepConfig,
  AssignConversationStepConfig,
  AssignDealStepConfig,
} from '@/types'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { addContactTagIfAbsent } from '@/lib/contacts/tag-write'
import { MAX_TAG_CHAIN_DEPTH, getTagChainDepth } from '@/lib/contacts/tag-chain'
import { engineSendText, engineSendTemplate, engineSendInteractive } from './meta-send'
import { pickRoundRobinDealAssignee, resolveAssigneeProfileId } from './round-robin'
import { validateInteractivePayload } from '@/lib/whatsapp/interactive'
import { isBlockedDestination, pinnedFetch } from '@/lib/webhooks/pinned-fetch'
import { isDeliverableUrl } from '@/lib/webhooks/ssrf'
import { stepPermission } from './step-permission'
import { canReply } from './can-reply'
import { DEFAULT_TIME_ZONE, isWithinHours } from './engine-time'
import { log, withLogContext } from '@/lib/observability/log'

// ------------------------------------------------------------
// Public API
// ------------------------------------------------------------

export interface AutomationContext {
  /** Internal policy inherited by wait steps and chained tag events. */
  commercial_intake?: boolean
  /** Raw message text, for keyword_match + message_content conditions. */
  message_text?: string
  /** Conversation the event belongs to, if any. */
  conversation_id?: string
  /** Arbitrary variables accumulated during execution. */
  vars?: Record<string, unknown>
  /** The tag id that was added, for tag_added trigger. */
  tag_id?: string
  /** Agent the conversation was assigned to, for conversation_assigned. */
  agent_id?: string
  /** Button / list-row id the customer tapped, for interactive_reply. */
  interactive_reply_id?: string
}

export interface DispatchInput {
  /** Account-level tenancy key. Drives the lookup of which active
   *  automations to fire — `automations.account_id` is the tenant
   *  isolation after migration 017. Replaces the previous `userId`
   *  field; the per-automation user_id is read off each row when
   *  needed (sender identity for outbound messages, log audit). */
  accountId: string
  triggerType: AutomationTriggerType
  contactId?: string | null
  context?: AutomationContext
  /**
   * What set this off, e.g. the id of the inbound message. Each automation
   * takes it once: dispatching it again runs only those that had not begun.
   */
  sourceId?: string
}

/**
 * Fire all active automations matching the given trigger for an
 * account.
 *
 * Must never throw — callers use fire-and-forget from the webhook.
 * All errors are caught and logged; per-automation failures are
 * recorded into automation_logs with status='failed'.
 */
export async function runAutomationsForTrigger(input: DispatchInput): Promise<void> {
  try {
    const db = supabaseAdmin()

    // Tenant isolation. `contactId` can be caller-supplied (the manual
    // POST /api/automations/engine entrypoint reads it straight from the
    // request body), and every step below runs through the service-role
    // client, which bypasses RLS. So before any step can touch the
    // contact, verify it actually belongs to this account. A foreign or
    // forged id is refused silently — callers are fire-and-forget, and a
    // distinct error would leak whether a given contact UUID exists.
    if (input.contactId) {
      const { data: owned, error: ownErr } = await db
        .from('contacts')
        .select('id')
        .eq('id', input.contactId)
        .eq('account_id', input.accountId)
        .maybeSingle()
      if (ownErr) {
        log.error('automation.dispatch_failed', { accountId: input.accountId, error: ownErr })
        return
      }
      if (!owned) {
        log.warn('automation.refused', { accountId: input.accountId, code: 'contact_not_in_account' })
        return
      }
    }

    const { data: automations, error } = await db
      .from('automations')
      .select('*')
      .eq('account_id', input.accountId)
      .eq('trigger_type', input.triggerType)
      .eq('is_active', true)

    if (error) {
      log.error('automation.dispatch_failed', { accountId: input.accountId, error })
      return
    }
    if (!automations || automations.length === 0) return

    for (const automation of automations as Automation[]) {
      if (!triggerMatches(automation, input.context)) continue
      try {
        await executeAutomation(automation, input)
      } catch (err) {
        log.error('automation.failed', { accountId: input.accountId, automation_id: automation.id, error: err })
      }
    }
  } catch (err) {
    log.error('automation.dispatch_failed', { accountId: input.accountId, error: err })
  }
}

export interface PendingExecution {
  id: string
  automation_id: string
  /** Audit-only; the automation row carries account_id for tenancy. */
  user_id: string | null
  account_id: string
  contact_id: string | null
  log_id: string | null
  parent_step_id: string | null
  branch: 'yes' | 'no' | null
  next_step_position: number
  context: AutomationContext
  /** Last finished step. Null on waits parked before migration 080. */
  resume_after_step_id?: string | null
  /** Condition whose branch this run does not leave. See `Run.stopAt`. */
  stop_at_step_id?: string | null
  /** Step begun and not confirmed when the previous holder stopped. */
  running_step_id?: string | null
  claim_token?: string | null
  attempts?: number
}

/** Who holds the row, and whether someone else left it halfway. */
export interface PendingClaim {
  token: string
  interrupted: boolean
}

/** Steps that only leave things as they should be: doing them twice changes
 *  nothing. The rest reach the customer, an outside system or the pipeline. */
const REPEATABLE = new Set([
  'wait', 'condition', 'add_tag', 'remove_tag', 'assign_conversation', 'assign_deal',
  'update_contact_field', 'close_conversation',
])
const MAX_RECOVERIES = 3

/**
 * Resume a run that was parked at a wait step. The caller has already claimed
 * the row; `claim` says under which token (`resumeDueAutomations` does both).
 * Resolves to whether the run went on without failing.
 */
export async function resumePendingExecution(
  row: PendingExecution,
  claim?: PendingClaim,
): Promise<boolean> {
  return withLogContext({ accountId: row.account_id, automation_id: row.automation_id }, async () => {
    try {
      return await resume(row, claim)
    } catch (error) {
      log.error('automation.resume_failed', { error })
      await closePending(row.id, 'failed')
      await finalizeLog(row.log_id, 'failed', describe(error))
      return false
    }
  })
}

async function resume(row: PendingExecution, claim?: PendingClaim): Promise<boolean> {
  const db = supabaseAdmin()
  const held = claim ?? { token: crypto.randomUUID(), interrupted: false }
  let pending = row
  if (!claim) {
    // Claimed by status alone: take it under a token and read all of it.
    const { data, error } = await db
      .from('automation_pending_executions')
      .update({ claim_token: held.token, claimed_at: new Date().toISOString() })
      .eq('id', row.id)
      .eq('status', 'running')
      .is('claim_token', null)
      .select('*')
      .maybeSingle()
    if (error) throw new Error(error.message)
    if (!data) return true
    pending = data as PendingExecution
  }

  const { data: automation, error } = await db
    .from('automations')
    .select('*')
    .eq('id', pending.automation_id)
    .single()
  if (error || !automation) throw new Error(error?.message ?? 'missing automation')

  // Turning an automation off also stops the runs it left waiting.
  if (!(automation as Automation).is_active) {
    await closePending(pending.id, 'failed')
    await finalizeLog(pending.log_id, 'partial', 'automation was turned off during the wait')
    return true
  }

  const steps = await loadSteps(pending.automation_id)
  const run: Run = {
    automation: automation as StoredAutomation,
    contactId: pending.contact_id,
    context: pending.context ?? {},
    triggerEvent: 'resumed_wait',
    logId: pending.log_id,
    steps,
    results: (await loadLog(pending.log_id)).steps_executed,
    stopAt: pending.stop_at_step_id ?? null,
    pending: { id: pending.id, token: held.token },
  }

  let last: AutomationStep | undefined
  let lost = 'the automation was changed during the wait, and this run cannot tell where to go on'
  if (pending.resume_after_step_id) {
    last = steps.find((step) => step.id === pending.resume_after_step_id)
    if (!last) lost = 'the step this run was waiting on was removed'
    // Moved out of the branch it must not leave: what follows may have run.
    if (last && run.stopAt && !conditionsAbove(steps, last).some((step) => step.id === run.stopAt)) last = undefined
  } else {
    last = waitBefore080(pending, steps, run.results)
    run.stopAt = last?.parent_step_id ?? null
  }
  if (!last) {
    await closePending(pending.id, 'failed')
    await finalizeLog(pending.log_id, 'partial', lost)
    return true
  }

  if (held.interrupted) {
    const reason = whyNotRepeat(pending, steps)
    if (reason) {
      const step = steps.find((s) => s.id === pending.running_step_id)
      if (step) run.results.push({ step_id: step.id, step_type: step.step_type, status: 'failed', detail: reason })
      log.warn('automation.not_repeated', { code: 'interrupted', step_type: step?.step_type })
      await closePending(pending.id, 'failed')
      await finalizeLog(run.logId, 'failed', reason, run.results)
      return false
    }
  }

  const outcome = await executeFrom(run, after(last))
  // Someone else holds it now: the row is theirs to close.
  if (outcome === 'lost') return true
  await closePending(pending.id, outcome === 'failed' ? 'failed' : 'done')
  return outcome !== 'failed'
}

/**
 * The step where a run parked before migration 080 is waiting, or undefined if
 * that cannot be told. Those rows only have a position, and saving the
 * automation clears their parent, so the history has to confirm it.
 */
function waitBefore080(
  pending: PendingExecution,
  steps: AutomationStep[],
  results: AutomationLogStepResult[],
): AutomationStep | undefined {
  const detached = !pending.parent_step_id && Boolean(pending.branch)
  const matches = steps.filter(
    (step) =>
      step.step_type === 'wait' &&
      step.position === pending.next_step_position - 1 &&
      (step.branch ?? null) === pending.branch &&
      (detached || (step.parent_step_id ?? null) === pending.parent_step_id),
  )
  // Without any history, the process died before writing it.
  const known = results.length === 0 && !detached
    ? matches
    : matches.filter((step) => results.some((result) => result.step_id === step.id))
  return known.length === 1 ? known[0] : undefined
}

/** The conditions a step is inside of, from the closest one outwards. */
function conditionsAbove(steps: AutomationStep[], step: AutomationStep): AutomationStep[] {
  const found: AutomationStep[] = []
  let current: AutomationStep | undefined = step
  while (current?.parent_step_id) {
    const parentId: string = current.parent_step_id
    current = steps.find((s) => s.id === parentId)
    if (current) found.push(current)
  }
  return found
}

/** Why a run left halfway cannot go on by itself, or null if it can. */
function whyNotRepeat(pending: PendingExecution, steps: AutomationStep[]): string | null {
  // Without a token it was held by a version that did not write down its steps.
  if (!pending.claim_token) return 'interrupted; not repeated because some steps may already have run'
  if ((pending.attempts ?? 0) >= MAX_RECOVERIES) return 'interrupted too many times'
  if (!pending.running_step_id) return null
  const step = steps.find((s) => s.id === pending.running_step_id)
  return step && REPEATABLE.has(step.step_type)
    ? null
    : 'interrupted while this step was running; not repeated because it may already have gone out'
}

// ------------------------------------------------------------
// Internal execution
// ------------------------------------------------------------

type StoredAutomation = Automation & { updated_by?: string | null }

interface ExecuteArgs {
  automation: StoredAutomation
  contactId: string | null
  context: AutomationContext
  triggerEvent: string
}

interface Run extends ExecuteArgs {
  logId: string | null
  steps: AutomationStep[]
  /** Everything the history shows for this run, in order. */
  results: AutomationLogStepResult[]
  /**
   * Condition whose branch this run does not leave. Before migration 080 a wait
   * inside a branch held only the branch: the steps below ran right away, or
   * wait in a row of their own. Null: go on to the end.
   */
  stopAt: string | null
  /** Set when the run comes from a wait. */
  pending?: { id: string; token: string }
}

interface Cursor {
  parentStepId: string | null
  branch: 'yes' | 'no' | null
  position: number
}

const after = (step: AutomationStep): Cursor => ({
  parentStepId: step.parent_step_id ?? null,
  branch: step.branch ?? null,
  position: step.position + 1,
})

/** The next step at this level, if there is one. */
const stepAt = (steps: AutomationStep[], { parentStepId, branch, position }: Cursor): AutomationStep | undefined =>
  steps
    .filter(
      (s) =>
        (s.parent_step_id ?? null) === parentStepId &&
        (parentStepId === null || s.branch === (branch ?? 'yes')) &&
        s.position >= position,
    )
    .sort((a, b) => a.position - b.position)[0]

async function loadSteps(automationId: string): Promise<AutomationStep[]> {
  const { data, error } = await supabaseAdmin()
    .from('automation_steps')
    .select('*')
    .eq('automation_id', automationId)
    .order('position', { ascending: true })
  if (error) throw new Error(error.message)
  return (data ?? []) as AutomationStep[]
}

async function executeAutomation(automation: Automation, input: DispatchInput) {
  const db = supabaseAdmin()

  const { data: created, error: logErr } = await db
    .from('automation_logs')
    .insert({
      automation_id: automation.id,
      // Tenancy: matches automation.account_id (NOT NULL post-017).
      account_id: automation.account_id,
      // Audit: keeps the historical "author of this automation"
      // pointer so logs still attribute to the right user even
      // after teammates join the account.
      user_id: automation.user_id,
      contact_id: input.contactId ?? null,
      trigger_event: input.triggerType,
      source_id: input.sourceId ?? null,
      steps_executed: [],
      // Becomes success only once everything is done.
      status: 'running',
    })
    .select()
    .single()

  if (logErr?.code === '23505') {
    log.warn('automation.not_repeated', {
      accountId: automation.account_id, automation_id: automation.id, code: 'already_begun',
    })
    return
  }
  if (logErr || !created) {
    log.error('automation.log_not_created', { error: logErr })
    return
  }

  try {
    await executeFrom(
      {
        automation,
        contactId: input.contactId ?? null,
        context: input.context ?? {},
        triggerEvent: input.triggerType,
        logId: created.id,
        steps: await loadSteps(automation.id),
        results: [],
        stopAt: null,
      },
      { parentStepId: null, branch: null, position: 0 },
    )
  } catch (error) {
    await finalizeLog(created.id, 'failed', describe(error))
    throw error
  }

  // Atomic counter update via the SQL function from migration 007.
  // Doing this with a client-side read-modify-write raced when the
  // same automation fired for two contacts simultaneously — both
  // would read N and both write N+1, losing one count permanently.
  const { error: rpcErr } = await db.rpc('increment_automation_execution_count', {
    p_automation_id: automation.id,
  })
  if (rpcErr) log.error('automation.count_failed', { error: rpcErr })
}

/**
 * Walks the steps in the order the editor draws them: a condition's branch
 * first, and then whatever comes after the condition. A wait or a failure
 * inside a branch therefore holds back the steps below it, as it does outside.
 */
async function executeFrom(
  run: Run,
  start: Cursor,
): Promise<'completed' | 'waiting' | 'failed' | 'lost'> {
  let cursor = start
  for (;;) {
    const { parentStepId } = cursor
    const step = stepAt(run.steps, cursor)

    if (!step) {
      const condition = parentStepId && parentStepId !== run.stopAt
        ? run.steps.find((s) => s.id === parentStepId)
        : undefined
      if (!condition) {
        await completeLog(run)
        return 'completed'
      }
      cursor = after(condition)
      continue
    }

    if (!(await beginStep(run, step))) {
      log.warn('automation.claim_lost', { automation_id: run.automation.id })
      return 'lost'
    }

    let detail: string
    try {
      if (step.step_type === 'wait') {
        const cfg = step.step_config as WaitStepConfig
        const { error } = await supabaseAdmin().rpc('schedule_automation_wait', {
          p_automation: run.automation.id,
          p_step: step.id,
          p_contact: run.contactId,
          p_log: run.logId,
          p_context: run.context,
          p_delay_seconds: waitMs(cfg) / 1000,
          p_stop_at: run.stopAt,
        })
        if (error) throw new Error(`the wait could not be saved: ${error.message}`)
        run.results.push({
          step_id: step.id,
          step_type: step.step_type,
          status: 'success',
          detail: `waiting ${cfg.amount} ${cfg.unit}`,
        })
        // A reason already written is from another part of this run: keep it.
        await finalizeLog(run.logId, 'partial', undefined, run.results)
        return 'waiting'
      }

      if (step.step_type === 'condition') {
        const taken = (await evaluateCondition(step.step_config as ConditionStepConfig, run)) ? 'yes' : 'no'
        run.results.push({ step_id: step.id, step_type: 'condition', status: 'success', detail: `branch=${taken}` })
        cursor = { parentStepId: step.id, branch: taken, position: 0 }
        continue
      }

      detail = await runStep(step, run)
    } catch (err) {
      const message = describe(err)
      run.results.push({ step_id: step.id, step_type: step.step_type, status: 'failed', detail: message })
      await finalizeLog(run.logId, 'failed', message, run.results)
      return 'failed'
    }

    run.results.push({ step_id: step.id, step_type: step.step_type, status: 'success', detail })
    await finishStep(run, step)
    cursor = after(step)
  }
}

/**
 * On a resumed run, writes down which step is about to run and renews the
 * claim. False when the claim is no longer ours: nothing may go out then.
 */
async function beginStep(run: Run, step: AutomationStep): Promise<boolean> {
  if (!run.pending) return true
  const { data, error } = await supabaseAdmin()
    .from('automation_pending_executions')
    .update({ running_step_id: step.id, claimed_at: new Date().toISOString() })
    .eq('id', run.pending.id)
    .eq('claim_token', run.pending.token)
    .eq('status', 'running')
    .select('id')
  if (error) throw new Error(error.message)
  return (data ?? []).length > 0
}

/** Records a finished step, so a run cut short shows how far it got. */
async function finishStep(run: Run, step: AutomationStep): Promise<void> {
  const db = supabaseAdmin()
  if (run.pending) {
    const { error } = await db
      .from('automation_pending_executions')
      .update({ resume_after_step_id: step.id, stop_at_step_id: run.stopAt, running_step_id: null })
      .eq('id', run.pending.id)
      .eq('claim_token', run.pending.token)
    // `running_step_id` stays set, so nothing would repeat this step.
    if (error) log.error('automation.progress_not_saved', { error })
  }
  if (!run.logId) return
  const { error } = await db.from('automation_logs').update({ steps_executed: run.results }).eq('id', run.logId)
  if (error) log.error('automation.progress_not_saved', { error })
}

async function runStep(step: AutomationStep, args: ExecuteArgs): Promise<string> {
  const db = supabaseAdmin()

  if (args.context.commercial_intake && (step.step_type === 'create_deal' || step.step_type === 'assign_deal')) {
    return 'Commercial intake requires a human to manage the pipeline'
  }

  // A permission withdrawn from whoever last saved the steps stops what they
  // automated. Once they have left, the automation is still the company's, so it
  // keeps running.
  const permission = stepPermission(step.step_type)
  // Null: their login was deleted (migration 085). Same as having left.
  const authorId = args.automation.updated_by ?? args.automation.user_id
  if (permission && authorId) {
    const { data: author, error: authorErr } = await db.from('profiles').select('user_id')
      .eq('user_id', authorId).eq('account_id', args.automation.account_id).maybeSingle()
    if (authorErr) throw new Error('Could not verify the permissions of the automation author')
    if (author) {
      const { data: allowed, error } = await db.rpc('account_user_has_permission', {
        target_account_id: args.automation.account_id, target_user_id: author.user_id, target_permission: permission,
      })
      if (error) throw new Error('Could not verify the permissions of the automation author')
      if (!allowed) throw new Error(`The author no longer has the ${permission} permission`)
    }
  }

  switch (step.step_type) {
    case 'send_message': {
      const cfg = step.step_config as SendMessageStepConfig
      if (!args.contactId) throw new Error('send_message needs a contact')
      const text = interpolate(cfg.text, args)
      if (!text.trim()) throw new Error('send_message has empty text')
      const conversationId = await resolveConversationId(args)
      const { whatsapp_message_id } = await engineSendText({
        accountId: args.automation.account_id,
        userId: args.automation.user_id,
        conversationId,
        contactId: args.contactId,
        text,
      })
      return `sent via Meta (${whatsapp_message_id})`
    }

    case 'send_buttons':
    case 'send_list': {
      const payload = step.step_config as SendButtonsStepConfig | SendListStepConfig
      if (!args.contactId) throw new Error(`${step.step_type} needs a contact`)
      // Validate against Meta's limits before the network call so a bad
      // payload surfaces as a clear failed-step detail rather than a raw
      // Meta 400 mid-conversation.
      const check = validateInteractivePayload(payload)
      if (!check.ok) throw new Error(check.error)
      const conversationId = await resolveConversationId(args)
      const { whatsapp_message_id } = await engineSendInteractive({
        accountId: args.automation.account_id,
        userId: args.automation.user_id,
        conversationId,
        contactId: args.contactId,
        payload,
      })
      return `interactive sent via Meta (${whatsapp_message_id})`
    }

    case 'send_template': {
      const cfg = step.step_config as SendTemplateStepConfig
      if (!args.contactId) throw new Error('send_template needs a contact')
      if (!cfg.template_name) throw new Error('send_template needs template_name')
      const conversationId = await resolveConversationId(args)
      // Meta templates use positional {{1}}, {{2}}, … placeholders, so
      // we MUST emit params in strict numeric order. Lexicographic sort
      // of "1", "2", …, "10" yields "1", "10", "2", … which silently
      // scrambles every template with ≥10 variables.
      const params = cfg.variables
        ? Object.keys(cfg.variables)
            .sort((a, b) => {
              const na = Number(a)
              const nb = Number(b)
              const aNum = Number.isFinite(na)
              const bNum = Number.isFinite(nb)
              if (aNum && bNum) return na - nb
              if (aNum) return -1
              if (bNum) return 1
              return a.localeCompare(b)
            })
            .map((k) => String(cfg.variables![k]))
        : []
      const { whatsapp_message_id } = await engineSendTemplate({
        accountId: args.automation.account_id,
        userId: args.automation.user_id,
        conversationId,
        contactId: args.contactId,
        templateName: cfg.template_name,
        language: cfg.language,
        params,
      })
      return `template sent via Meta (${whatsapp_message_id})`
    }

    case 'add_tag': {
      const cfg = step.step_config as TagStepConfig
      if (!args.contactId || !cfg.tag_id) throw new Error('add_tag needs contact + tag_id')
      const added = await addContactTagIfAbsent(db, {
        accountId: args.automation.account_id,
        contactId: args.contactId,
        tagId: cfg.tag_id,
      })
      if (!added) return `tag ${cfg.tag_id} already present`

      const depth = getTagChainDepth(args.context)
      if (depth >= MAX_TAG_CHAIN_DEPTH) {
        log.warn('automation.tag_chain_stopped', {
          accountId: args.automation.account_id, automation_id: args.automation.id, depth,
        })
        return `tag ${cfg.tag_id} added; tag_added dispatch skipped at depth ${depth}`
      }

      await runAutomationsForTrigger({
        accountId: args.automation.account_id,
        triggerType: 'tag_added',
        contactId: args.contactId,
        context: {
          ...args.context,
          tag_id: cfg.tag_id,
          vars: {
            ...(args.context.vars ?? {}),
            _tag_chain_depth: depth + 1,
          },
        },
      })
      return `tag ${cfg.tag_id} added and tag_added dispatched`
    }

    case 'remove_tag': {
      // See add_tag: tenant scoping relies on the runAutomationsForTrigger
      // ownership guard, since contact_tags carries no account_id.
      const cfg = step.step_config as TagStepConfig
      if (!args.contactId || !cfg.tag_id) throw new Error('remove_tag needs contact + tag_id')
      check(await db
        .from('contact_tags')
        .delete()
        .eq('contact_id', args.contactId)
        .eq('tag_id', cfg.tag_id))
      return `tag ${cfg.tag_id} removed`
    }

    case 'assign_conversation': {
      const cfg = step.step_config as AssignConversationStepConfig
      if (!args.contactId) throw new Error('assign_conversation needs a contact')
      let candidates = cfg.agent_id ? [cfg.agent_id] : []
      if (cfg.mode === 'round_robin') {
        // Not a real rotation yet: the first member able to reply takes it.
        const { data: profiles, error } = await db
          .from('profiles')
          .select('user_id')
          .eq('account_id', args.automation.account_id)
          .order('created_at')
        if (error) throw new Error(error.message)
        candidates = (profiles ?? []).map((p: { user_id: string }) => p.user_id)
      }
      let agentId: string | undefined
      for (const candidate of candidates) {
        if (await canReply(db, args.automation.account_id, candidate)) {
          agentId = candidate
          break
        }
      }
      if (!agentId) return 'no agent resolved'
      check(await db
        .from('conversations')
        .update({ assigned_agent_id: agentId })
        .eq('account_id', args.automation.account_id)
        .eq('contact_id', args.contactId))
      return `assigned to ${agentId}`
    }

    case 'update_contact_field': {
      const cfg = step.step_config as UpdateContactFieldStepConfig
      if (!args.contactId) throw new Error('update_contact_field needs a contact')
      // Resolve workflow variables ({{ vars.* }}, {{ message.text }}) so custom
      // values can be populated dynamically from the triggering context.
      const value = interpolate(cfg.value, args)

      // Custom fields are encoded as `custom:<custom_field_id>`; anything else
      // is a built-in contact column.
      if (cfg.field.startsWith('custom:')) {
        const customFieldId = cfg.field.slice('custom:'.length)
        if (!customFieldId) {
          return `field ${cfg.field} not writable from automations`
        }
        // Defense in depth: the service-role client bypasses RLS, so confirm
        // the field definition belongs to this account before writing.
        const { data: field, error: fieldErr } = await db
          .from('custom_fields')
          .select('id')
          .eq('id', customFieldId)
          .eq('account_id', args.automation.account_id)
          .maybeSingle()
        if (fieldErr) throw new Error(fieldErr.message)
        if (!field) {
          return `field ${cfg.field} not writable from automations`
        }
        // Upsert on the table's UNIQUE(contact_id, custom_field_id) so repeated
        // runs overwrite rather than duplicate. Tenancy is enforced above and,
        // for the contact side, by the entry-point ownership guard.
        check(await db
          .from('contact_custom_values')
          .upsert(
            { contact_id: args.contactId, custom_field_id: customFieldId, value },
            { onConflict: 'contact_id,custom_field_id' },
          ))
        return `custom field updated`
      }

      const allowed = new Set(['name', 'email', 'company'])
      if (!allowed.has(cfg.field)) {
        return `field ${cfg.field} not writable from automations`
      }
      // Defense in depth: scope the service-role write to the account so
      // a future caller that skips the entry-point ownership guard still
      // cannot write across tenants.
      check(await db
        .from('contacts')
        .update({ [cfg.field]: value, updated_at: new Date().toISOString() })
        .eq('id', args.contactId)
        .eq('account_id', args.automation.account_id))
      return `${cfg.field} updated`
    }

    case 'create_deal': {
      const cfg = step.step_config as CreateDealStepConfig
      if (!cfg.pipeline_id || !cfg.stage_id) throw new Error('create_deal needs pipeline + stage')
      // Match the account's configured default currency rather than
      // the static `deals.currency` DB default — keeps automation-
      // created deals consistent with the one-currency-per-account
      // rule (issue #218). Fall back to USD if the row is somehow
      // missing the value (pre-021 forks).
      const { data: acct, error: acctErr } = await db
        .from('accounts')
        .select('default_currency')
        .eq('id', args.automation.account_id)
        .maybeSingle()
      if (acctErr) throw new Error(acctErr.message)

      // Optional — configs saved before Phase 4 have no `assignment`
      // key at all, which resolves to undefined here and leaves the
      // deal unassigned, exactly like before this field existed.
      let assignedTo: string | undefined
      if (cfg.assignment?.mode === 'specific' && cfg.assignment.assignee_id) {
        // assignee_id is an auth.users id (the AgentSelect picker, shared
        // with assign_conversation); deals.assigned_to wants profiles.id.
        assignedTo =
          (await resolveAssigneeProfileId(
            db,
            args.automation.account_id,
            cfg.assignment.assignee_id,
          )) ?? undefined
      } else if (cfg.assignment?.mode === 'round_robin') {
        assignedTo = (await pickRoundRobinDealAssignee(db, args.automation.account_id)) ?? undefined
      }

      check(await db.from('deals').insert({
        // Tenancy + audit, same split as automation_logs above.
        account_id: args.automation.account_id,
        user_id: args.automation.user_id,
        pipeline_id: cfg.pipeline_id,
        stage_id: cfg.stage_id,
        contact_id: args.contactId,
        title: interpolate(cfg.title, args),
        value: cfg.value ?? 0,
        currency: acct?.default_currency ?? 'USD',
        status: 'open',
        assigned_to: assignedTo ?? null,
      }))
      return assignedTo ? `deal created, assigned to ${assignedTo}` : 'deal created'
    }

    case 'assign_deal': {
      const cfg = step.step_config as AssignDealStepConfig
      if (!args.contactId) throw new Error('assign_deal needs a contact')
      let assigneeId: string | undefined
      if (cfg.mode === 'specific' && cfg.assignee_id) {
        assigneeId =
          (await resolveAssigneeProfileId(db, args.automation.account_id, cfg.assignee_id)) ??
          undefined
      } else if (cfg.mode === 'round_robin') {
        assigneeId = (await pickRoundRobinDealAssignee(db, args.automation.account_id)) ?? undefined
      }
      if (!assigneeId) return 'no assignee resolved'
      // Only open deals — a won/lost deal is decided, not something a
      // later automation step should silently hand to someone else.
      check(await db
        .from('deals')
        .update({ assigned_to: assigneeId })
        .eq('account_id', args.automation.account_id)
        .eq('contact_id', args.contactId)
        .eq('status', 'open'))
      return `assigned to ${assigneeId}`
    }

    case 'send_webhook': {
      const cfg = step.step_config as SendWebhookStepConfig
      if (!cfg.url) throw new Error('send_webhook needs url')
      // SSRF guard: the URL and headers are account-controlled and the
      // server makes the request, so refuse any destination that resolves
      // to a private / loopback / link-local / reserved address. Mirrors
      // the webhook_endpoints delivery path (see lib/webhooks/deliver.ts).
      if (!(await isDeliverableUrl(cfg.url))) {
        throw new Error('send_webhook: destination not allowed')
      }
      const body = cfg.body_template ? interpolate(cfg.body_template, args) : JSON.stringify(args.context)
      const res = await pinnedFetch(cfg.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(cfg.headers ?? {}) },
        body,
        // Bound the request so a slow host can't tie up the runner.
        signal: AbortSignal.timeout(10_000),
      }).catch((err: unknown) => {
        if (isBlockedDestination(err)) throw new Error('send_webhook: destination not allowed')
        throw err
      })
      if (!res.ok) throw new Error(`webhook returned ${res.status}`)
      return `webhook ${res.status}`
    }

    case 'close_conversation': {
      if (!args.contactId) throw new Error('close_conversation needs a contact')
      check(await db
        .from('conversations')
        .update({ status: 'closed', updated_at: new Date().toISOString() })
        .eq('account_id', args.automation.account_id)
        .eq('contact_id', args.contactId))
      return 'conversation closed'
    }

    default:
      return `unknown step: ${step.step_type}`
  }
}

// ------------------------------------------------------------
// Helpers
// ------------------------------------------------------------

/**
 * Pick the conversation a send-type step should use. Prefer the id the
 * webhook handed us (it's the one that just got the inbound message);
 * fall back to the contact's conversation for resumed/wait paths and
 * manual engine POSTs. Throws if none exists — send steps have
 * no meaningful target without a conversation.
 */
async function resolveConversationId(args: ExecuteArgs): Promise<string> {
  const fromCtx = args.context.conversation_id
  if (fromCtx) {
    // After a wait the chat may have been deleted: the contact's current one
    // takes its place. Whose chat it is gets checked before sending.
    const { count, error } = await supabaseAdmin()
      .from('conversations')
      .select('id', { count: 'exact', head: true })
      .eq('id', fromCtx)
    if (error || count !== 0) return fromCtx
  }
  if (!args.contactId) throw new Error('cannot resolve conversation: no contact')
  const { data, error } = await supabaseAdmin()
    .from('conversations')
    .select('id')
    .eq('account_id', args.automation.account_id)
    .eq('contact_id', args.contactId)
    .maybeSingle()
  if (error) throw new Error(`conversation lookup failed: ${error.message}`)
  if (!data?.id) {
    const prefix = args.triggerEvent === 'tag_added'
      ? 'tag_added automation cannot send'
      : 'cannot send'
    throw new Error(`${prefix}: contact has no existing conversation`)
  }
  return data.id as string
}

export function triggerMatches(automation: Automation, ctx: AutomationContext | undefined): boolean {
  if (automation.trigger_type === 'keyword_match') {
    const cfg = automation.trigger_config as KeywordMatchTriggerConfig
    if (!cfg?.keywords || cfg.keywords.length === 0) return false
    const text = (ctx?.message_text ?? '').toString()
    if (!text) return false
    const haystack = cfg.case_sensitive ? text : text.toLowerCase()
    return cfg.keywords.some((raw) => {
      const k = cfg.case_sensitive ? raw : raw.toLowerCase()
      return cfg.match_type === 'exact' ? haystack === k : haystack.includes(k)
    })
  }

  // Match on the tapped button / list-row id (exact). Lets multi-step
  // menus be chained: automation A sends buttons, automation B fires on
  // the reply id and sends the next step.
  if (automation.trigger_type === 'interactive_reply') {
    const cfg = automation.trigger_config as InteractiveReplyTriggerConfig
    const replyId = ctx?.interactive_reply_id
    if (!replyId || !Array.isArray(cfg?.reply_ids) || cfg.reply_ids.length === 0) {
      return false
    }
    return cfg.reply_ids.includes(replyId)
  }

  if (automation.trigger_type === 'tag_added') {
    const cfg = automation.trigger_config as TagTriggerConfig
    const tagId = ctx?.tag_id
    return Boolean(tagId && cfg?.tag_id && cfg.tag_id === tagId)
  }

  return true
}

async function evaluateCondition(cfg: ConditionStepConfig, args: ExecuteArgs): Promise<boolean> {
  const db = supabaseAdmin()
  switch (cfg.subject) {
    case 'tag_presence': {
      if (!args.contactId || !cfg.operand) return false
      // contact_tags has no account_id column (its RLS keys off the parent
      // contact), so tenant scoping here relies on the contact-ownership
      // guard in runAutomationsForTrigger.
      const { count, error } = await db
        .from('contact_tags')
        .select('id', { count: 'exact', head: true })
        .eq('contact_id', args.contactId)
        .eq('tag_id', cfg.operand)
      if (error) throw new Error(error.message)
      return (count ?? 0) > 0
    }
    case 'contact_field': {
      if (!args.contactId || !cfg.operand) return false
      // Scope to the account so the condition can't be turned into a
      // cross-tenant read oracle via the service-role client.
      const { data, error } = await db
        .from('contacts')
        .select(cfg.operand)
        .eq('id', args.contactId)
        .eq('account_id', args.automation.account_id)
        .maybeSingle()
      if (error) throw new Error(error.message)
      const v = (data as Record<string, unknown> | null)?.[cfg.operand]
      return v != null && String(v) === String(cfg.value ?? '')
    }
    case 'message_content': {
      const text = (args.context.message_text ?? '').toString()
      return text.toLowerCase().includes((cfg.value ?? '').toLowerCase())
    }
    case 'time_of_day': {
      // The clock is the company's, not the server's.
      const { data, error } = await db
        .from('accounts')
        .select('timezone')
        .eq('id', args.automation.account_id)
        .maybeSingle()
      if (error) throw new Error(error.message)
      return isWithinHours(cfg.operand ?? '', new Date(), (data?.timezone as string | undefined) ?? DEFAULT_TIME_ZONE)
    }
    default:
      return false
  }
}

function waitMs(cfg: WaitStepConfig): number {
  const unitMs = cfg.unit === 'days' ? 86_400_000 : cfg.unit === 'hours' ? 3_600_000 : 60_000
  return Math.max(1_000, cfg.amount * unitMs)
}

function interpolate(s: string, args: ExecuteArgs): string {
  return s.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, key) => {
    const [ns, prop] = String(key).split('.')
    if (ns === 'message' && prop === 'text') return String(args.context.message_text ?? '')
    if (ns === 'vars' && prop) return String(args.context.vars?.[prop] ?? '')
    return ''
  })
}

const describe = (err: unknown) => (err instanceof Error ? err.message : String(err))

/** The client returns its errors: a step whose write failed must not pass for done. */
function check(result: { error: { message: string } | null }): void {
  if (result.error) throw new Error(result.error.message)
}

interface StoredLog {
  steps_executed: AutomationLogStepResult[]
  status?: string
  error_message?: string | null
}

async function loadLog(logId: string | null): Promise<StoredLog> {
  if (!logId) return { steps_executed: [] }
  const { data, error } = await supabaseAdmin()
    .from('automation_logs')
    .select('steps_executed, status, error_message')
    .eq('id', logId)
    .maybeSingle()
  if (error) throw new Error(error.message)
  return (data as StoredLog | null) ?? { steps_executed: [] }
}

/**
 * Nothing is left to do here. It is a success only if nothing else in the same
 * history failed, was skipped or is still waiting: before migration 080 one run
 * could leave several waits behind.
 */
async function completeLog(run: Run): Promise<void> {
  if (!run.pending || !run.logId) return finalizeLog(run.logId, 'success', null, run.results)

  const failed = run.results.find((result) => result.status === 'failed')
  if (failed) return finalizeLog(run.logId, 'failed', failed.detail ?? 'a step failed', run.results)

  const stop = run.steps.find((step) => step.id === run.stopAt)
  const unconfirmed = stop && [stop, ...conditionsAbove(run.steps, stop)].some((condition) => {
    const below = stepAt(run.steps, after(condition))
    return below && !run.results.some((result) => result.step_id === below.id)
  })
  if (unconfirmed) {
    log.warn('automation.not_repeated', { code: 'below_unconfirmed' })
    return finalizeLog(
      run.logId, 'partial',
      'the steps below the condition were not sent: they may have run before the update, but the history does not show it',
      run.results,
    )
  }

  const earlier = await loadLog(run.logId)
  if (earlier.error_message) {
    return finalizeLog(run.logId, earlier.status === 'failed' ? 'failed' : 'partial', undefined, run.results)
  }
  const { data: waiting, error } = await supabaseAdmin()
    .from('automation_pending_executions')
    .select('id')
    .eq('log_id', run.logId)
    .neq('id', run.pending.id)
    .in('status', ['pending', 'running'])
    .limit(1)
  if (error) throw new Error(error.message)
  await finalizeLog(run.logId, waiting.length > 0 ? 'partial' : 'success', null, run.results)
}

/** Without `errorMessage`, the one it has stays. If this fails the history stays `running`, and the cron closes it as failed. */
async function finalizeLog(
  logId: string | null,
  status: 'success' | 'partial' | 'failed',
  errorMessage: string | null | undefined,
  results?: AutomationLogStepResult[],
) {
  if (!logId) return
  const { error } = await supabaseAdmin()
    .from('automation_logs')
    .update({ status, ...(errorMessage === undefined ? {} : { error_message: errorMessage }), ...(results ? { steps_executed: results } : {}) })
    .eq('id', logId)
  if (error) log.error('automation.log_not_saved', { error, code: status })
}

/** What the customer wrote is only kept while the run still needs it. */
async function closePending(id: string, status: 'done' | 'failed') {
  const { error } = await supabaseAdmin()
    .from('automation_pending_executions')
    .update({ status, context: {}, running_step_id: null })
    .eq('id', id)
  if (error) log.error('automation.wait_not_closed', { error, code: status })
}
