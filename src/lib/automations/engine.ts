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
} from '@/types';
import {
  getAccountDefaultCurrency,
  listAccountMembers,
} from '@/lib/db/repositories/account.repo';
import { AccountConflictError } from '@/lib/db/repositories/account-errors';
import {
  appendAutomationLogResults,
  claimPendingExecutionById,
  createAutomationLog,
  expireAwaitingReplyExecutions,
  findAndClaimAwaitingReplyExecution,
  getAutomationById,
  incrementAutomationExecutionCount,
  listActiveAutomationsForTrigger,
  parkPendingAutomationExecution,
  requeueStalledPendingExecutions,
  supersedePendingExecutions,
  updateAutomationLog,
  updatePendingExecutionStatus,
  type AutomationDto,
} from '@/lib/db/repositories/automation.repo';
import {
  addContactTagAtomic,
  getContactById,
  listCustomFields,
  removeContactTagAtomic,
  setContactCustomValues,
  updateContact,
} from '@/lib/db/repositories/contact.repo';
import {
  getConversationById,
  listConversations,
  updateConversation,
} from '@/lib/db/repositories/inbox.repo';
import { createDeal } from '@/lib/db/repositories/pipeline.repo';
import { MAX_TAG_CHAIN_DEPTH, getTagChainDepth } from '@/lib/contacts/tag-chain';
import { engineSendText, engineSendTemplate, engineSendInteractive } from './meta-send';
import { validateInteractivePayload } from '@/lib/whatsapp/interactive';
import { isDeliverableUrl } from '@/lib/webhooks/ssrf';
import { isBlockedDestinationError, pinnedFetch } from '@/lib/webhooks/pinned-fetch';
import { getT } from '@/lib/i18n/translate';
import { isWithinTimeWindow } from './time-of-day';

const tErr = getT('LibErrors.engine');

export interface AutomationContext {
  message_text?: string;
  conversation_id?: string;
  vars?: Record<string, unknown>;
  tag_id?: string;
  agent_id?: string;
  interactive_reply_id?: string;
}

export interface DispatchInput {
  accountId: string;
  triggerType: AutomationTriggerType;
  contactId?: string | null;
  context?: AutomationContext;
}

type EmbeddedStep = AutomationDto['steps'][number];

function stepsInScope(
  automation: AutomationDto,
  parentStepId: string | null,
  branch: 'yes' | 'no' | null,
  startPosition: number,
): EmbeddedStep[] {
  return (automation.steps ?? [])
    .filter((s) => {
      if (s.position < startPosition) return false;
      if (parentStepId === null) return s.parent_step_id === null;
      return s.parent_step_id === parentStepId && s.branch === (branch ?? 'yes');
    })
    .sort((a, b) => a.position - b.position);
}

export async function runAutomationsForTrigger(input: DispatchInput): Promise<void> {
  try {
    if (input.contactId) {
      const contact = await getContactById(input.accountId, input.contactId);
      if (!contact) {
        console.warn('[automations] contact not in account, refusing dispatch', input.contactId);
        return;
      }
    }

    if (input.context?.conversation_id) {
      const conv = await getConversationById(input.accountId, input.context.conversation_id);
      if (!conv) {
        console.warn(
          '[automations] conversation not in account, refusing dispatch',
          input.context.conversation_id,
        );
        return;
      }
    }

    const automations = await listActiveAutomationsForTrigger(
      input.accountId,
      input.triggerType,
    );
    if (automations.length === 0) return;

    for (const automation of automations) {
      if (!triggerMatches(automation as unknown as Automation, input.context)) continue;
      try {
        await executeAutomation(automation, input);
      } catch (err) {
        console.error('[automations] execute failed:', automation.id, err);
      }
    }
  } catch (err) {
    console.error('[automations] dispatch failed:', err);
  }
}

export async function resumePendingExecution(pending: {
  id: string;
  automation_id: string;
  user_id: string;
  account_id: string;
  contact_id: string | null;
  log_id: string | null;
  parent_step_id: string | null;
  branch: 'yes' | 'no' | null;
  next_step_position: number;
  parked_step_id?: string | null;
  context: AutomationContext;
}): Promise<void> {
  const automation = await getAutomationById(pending.account_id, pending.automation_id);
  if (!automation) {
    console.error('[automations] resume: missing automation', pending.automation_id);
    await updatePendingExecutionStatus(pending.account_id, pending.id, 'failed');
    return;
  }

  if (!automation.is_active) {
    await updatePendingExecutionStatus(pending.account_id, pending.id, 'expired');
    if (pending.log_id) {
      await updateAutomationLog(pending.account_id, pending.log_id, {
        errorMessage: tErr('pausedWhileWaiting'),
      });
    }
    return;
  }

  try {
    const resumePoint = resolveResumePoint(pending, automation);
    if (!resumePoint) {
      await updatePendingExecutionStatus(pending.account_id, pending.id, 'expired');
      if (pending.log_id) {
        await updateAutomationLog(pending.account_id, pending.log_id, {
          errorMessage: tErr('stepRemovedWhileWaiting'),
        });
      }
      return;
    }
    await runResumed({
      automation,
      contactId: pending.contact_id,
      context: pending.context ?? {},
      ...resumePoint,
      logId: pending.log_id,
      triggerEvent: 'resumed_wait',
    });
    await updatePendingExecutionStatus(pending.account_id, pending.id, 'done');
  } catch (err) {
    console.error('[automations] resume failed:', err);
    await updatePendingExecutionStatus(pending.account_id, pending.id, 'failed');
  }
}

export const REPLY_WAIT_MS = 24 * 60 * 60 * 1000;

export interface AwaitingReplyInput {
  accountId: string;
  contactId: string;
  context: Pick<AutomationContext, 'message_text' | 'conversation_id' | 'interactive_reply_id'>;
}

export async function resumeAwaitingReply(input: AwaitingReplyInput): Promise<boolean> {
  let claimedId: string | null = null;
  try {
    const pending = await findAndClaimAwaitingReplyExecution(
      input.accountId,
      input.contactId,
      new Date(),
    );
    if (!pending) return false;
    claimedId = pending._id;

    const automation = await getAutomationById(input.accountId, pending.automationId);
    if (!automation || !automation.is_active) {
      await updatePendingExecutionStatus(input.accountId, pending._id, 'expired');
      if (pending.logId) {
        await updateAutomationLog(input.accountId, pending.logId, {
          errorMessage: tErr('pausedWhileWaitingForReply'),
        });
      }
      return false;
    }

    const resumePoint = resolveResumePoint(
      {
        parent_step_id: pending.parentStepId ?? null,
        branch: pending.branch ?? null,
        next_step_position: pending.nextStepPosition,
        parked_step_id: pending.parkedStepId ?? null,
      },
      automation,
    );
    if (!resumePoint) {
      await updatePendingExecutionStatus(input.accountId, pending._id, 'expired');
      if (pending.logId) {
        await updateAutomationLog(input.accountId, pending.logId, {
          errorMessage: tErr('stepRemovedWhileWaiting'),
        });
      }
      return false;
    }

    await runResumed({
      automation,
      contactId: pending.contactId ?? null,
      context: {
        ...((pending.context as AutomationContext) ?? {}),
        message_text: input.context.message_text ?? '',
        conversation_id: input.context.conversation_id,
        interactive_reply_id: input.context.interactive_reply_id,
      },
      ...resumePoint,
      logId: pending.logId ?? null,
      triggerEvent: 'resumed_reply',
    });
    await updatePendingExecutionStatus(input.accountId, pending._id, 'done');
    return true;
  } catch (err) {
    console.error('[automations] awaiting-reply resume failed:', err);
    if (claimedId) {
      await updatePendingExecutionStatus(input.accountId, claimedId, 'failed').catch(() => {});
      return true;
    }
    return false;
  }
}

export async function expireAwaitingReplies(now: Date = new Date()): Promise<number> {
  try {
    const expired = await expireAwaitingReplyExecutions(now);
    for (const row of expired) {
      if (row.logId) {
        await updateAutomationLog(row.accountId, row.logId, {
          errorMessage: tErr('noReplyWithin24h'),
        });
      }
    }
    return expired.length;
  } catch (err) {
    console.error('[automations] expire awaiting replies failed:', err);
    return 0;
  }
}

interface PendingShape {
  parent_step_id: string | null;
  branch: 'yes' | 'no' | null;
  next_step_position: number;
  parked_step_id?: string | null;
}

type ResumePoint = Pick<ExecuteArgs, 'parentStepId' | 'branch' | 'startPosition'>;

function resolveResumePoint(
  pending: PendingShape,
  automation: AutomationDto,
): ResumePoint | null {
  if (pending.parked_step_id) {
    const parkedStep = (automation.steps ?? []).find(
      (s) => s.id === pending.parked_step_id,
    );
    if (!parkedStep) return null;
    return {
      parentStepId: parkedStep.parent_step_id ?? null,
      branch: parkedStep.parent_step_id ? (parkedStep.branch ?? 'yes') : null,
      startPosition: parkedStep.position + 1,
    };
  }
  if (pending.branch !== null && pending.parent_step_id === null) return null;
  return {
    parentStepId: pending.parent_step_id,
    branch: pending.branch,
    startPosition: pending.next_step_position,
  };
}

export const STALLED_CLAIM_MS = 15 * 60 * 1000;

export async function claimPendingExecution(
  id: string,
  now: Date = new Date(),
): Promise<boolean> {
  return claimPendingExecutionById(id, now);
}

export async function requeueStalledExecutions(
  now: Date = new Date(),
): Promise<number> {
  try {
    return await requeueStalledPendingExecutions(
      new Date(now.getTime() - STALLED_CLAIM_MS),
    );
  } catch (err) {
    console.error('[automations] requeue stalled executions failed:', err);
    return 0;
  }
}

async function executeAutomation(automation: AutomationDto, input: DispatchInput) {
  let log;
  try {
    log = await createAutomationLog(automation.account_id, automation.user_id, {
      automationId: automation.id,
      contactId: input.contactId ?? null,
      triggerEvent: input.triggerType,
      stepsExecuted: [],
      status: 'failed',
    });
  } catch (err) {
    console.error('[automations] cannot create log:', err);
    return;
  }

  await executeStepsFrom({
    automation,
    contactId: input.contactId ?? null,
    context: input.context ?? {},
    parentStepId: null,
    branch: null,
    startPosition: 0,
    logId: log._id,
    triggerEvent: input.triggerType,
  });

  try {
    await incrementAutomationExecutionCount(automation.account_id, automation.id);
  } catch (err) {
    console.error('[automations] increment counter failed:', err);
  }
}

interface ExecuteArgs {
  automation: AutomationDto;
  contactId: string | null;
  context: AutomationContext;
  parentStepId: string | null;
  branch: 'yes' | 'no' | null;
  startPosition: number;
  logId: string | null;
  triggerEvent: string;
}

type ScopeOutcome = 'completed' | 'suspended' | 'failed';

async function executeStepsFrom(args: ExecuteArgs): Promise<ScopeOutcome> {
  const steps = stepsInScope(
    args.automation,
    args.parentStepId,
    args.branch,
    args.startPosition,
  );

  if (steps.length === 0) {
    if (args.parentStepId === null && args.logId) {
      await updateAutomationLog(args.automation.account_id, args.logId, {
        status: 'success',
        errorMessage: null,
      });
    }
    return 'completed';
  }

  const results: AutomationLogStepResult[] = [];
  let status: 'success' | 'partial' | 'failed' = 'success';
  let errorMessage: string | null = null;

  for (const step of steps) {
    if (step.step_type === 'wait') {
      const cfg = step.step_config as unknown as WaitStepConfig;
      const waitErr = await parkForWait(step, args, new Date(Date.now() + waitMs(cfg)));
      if (waitErr) {
        errorMessage = tErr('scheduleWaitFailed', { message: waitErr.message });
        results.push({
          step_id: step.id,
          step_type: step.step_type as AutomationStep['step_type'],
          status: 'failed',
          detail: errorMessage,
        });
        status = 'failed';
        break;
      }
      results.push({
        step_id: step.id,
        step_type: step.step_type as AutomationStep['step_type'],
        status: 'success',
        detail: `waiting ${cfg.amount} ${cfg.unit}`,
      });
      return suspend(args, results, errorMessage);
    }

    try {
      if (step.step_type === 'condition') {
        const cfg = step.step_config as unknown as ConditionStepConfig;
        const taken = await evaluateCondition(cfg, args);
        results.push({
          step_id: step.id,
          step_type: 'condition',
          status: 'success',
          detail: `branch=${taken ? 'yes' : 'no'}`,
        });
        const branchOutcome = await executeStepsFrom({
          ...args,
          parentStepId: step.id,
          branch: taken ? 'yes' : 'no',
          startPosition: 0,
          logId: args.logId,
        });
        if (branchOutcome === 'suspended') {
          return suspend(args, results, errorMessage);
        }
        if (branchOutcome === 'failed') {
          status = 'failed';
          break;
        }
        continue;
      }

      const detail = await runStep(step, args);
      if (waitsForReply(step)) {
        await parkForReply(step, args);
        results.push({
          step_id: step.id,
          step_type: step.step_type as AutomationStep['step_type'],
          status: 'success',
          detail: `${detail}; waiting for reply`,
        });
        return suspend(args, results, errorMessage);
      }
      results.push({
        step_id: step.id,
        step_type: step.step_type as AutomationStep['step_type'],
        status: 'success',
        detail,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      results.push({
        step_id: step.id,
        step_type: step.step_type as AutomationStep['step_type'],
        status: 'failed',
        detail: msg,
      });
      status = 'failed';
      errorMessage = msg;
      break;
    }
  }

  if (args.logId) {
    await appendAutomationLogResults(
      args.automation.account_id,
      args.logId,
      results,
      args.parentStepId === null ? status : null,
      errorMessage,
    );
  }
  return status === 'failed' ? 'failed' : 'completed';
}

async function suspend(
  args: ExecuteArgs,
  results: AutomationLogStepResult[],
  errorMessage: string | null,
): Promise<ScopeOutcome> {
  if (args.logId) {
    await appendAutomationLogResults(
      args.automation.account_id,
      args.logId,
      results,
      args.parentStepId === null ? 'partial' : null,
      errorMessage,
    );
  }
  return 'suspended';
}

async function runResumed(args: ExecuteArgs): Promise<void> {
  let outcome = await executeStepsFrom(args);
  let owner = args.parentStepId;

  while (outcome === 'completed' && owner !== null) {
    const cond = (args.automation.steps ?? []).find((s) => s.id === owner);
    if (!cond) {
      if (args.logId) {
        await updateAutomationLog(args.automation.account_id, args.logId, {
          status: 'success',
        });
      }
      return;
    }
    owner = cond.parent_step_id ?? null;
    outcome = await executeStepsFrom({
      ...args,
      parentStepId: owner,
      branch: cond.branch ?? null,
      startPosition: cond.position + 1,
    });
  }

  if (outcome === 'failed' && owner !== null && args.logId) {
    await updateAutomationLog(args.automation.account_id, args.logId, {
      status: 'failed',
    });
  }
}

async function parkForWait(
  step: EmbeddedStep,
  args: ExecuteArgs,
  runAt: Date,
): Promise<{ message: string } | null> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      if (args.contactId) {
        const retired = await supersedePendingExecutions(args.automation.account_id, {
          automationId: args.automation.id,
          contactId: args.contactId,
          parkedStepId: step.id,
          status: 'pending',
        });
        for (const row of retired) {
          if (row.logId && row.logId !== args.logId) {
            await updateAutomationLog(args.automation.account_id, row.logId, {
              errorMessage: tErr('supersededByNewerRun'),
            });
          }
        }
      }
      await parkPendingAutomationExecution(
        args.automation.account_id,
        args.automation.user_id,
        {
          automationId: args.automation.id,
          contactId: args.contactId,
          logId: args.logId,
          parentStepId: args.parentStepId,
          branch: args.branch,
          nextStepPosition: step.position + 1,
          parkedStepId: step.id,
          context: args.context as unknown as Record<string, unknown>,
          runAt,
          status: 'pending',
        },
      );
      return null;
    } catch (err) {
      if (err instanceof AccountConflictError && attempt === 0) continue;
      return { message: err instanceof Error ? err.message : String(err) };
    }
  }
  return null;
}

function waitsForReply(step: EmbeddedStep): boolean {
  if (step.step_type !== 'send_buttons' && step.step_type !== 'send_list') return false;
  return (step.step_config as unknown as SendButtonsStepConfig).wait_for_reply === true;
}

async function parkForReply(step: EmbeddedStep, args: ExecuteArgs): Promise<void> {
  if (!args.contactId) throw new Error(tErr('needsContact', { step: step.step_type }));
  try {
    await supersedePendingExecutions(args.automation.account_id, {
      contactId: args.contactId,
      status: 'awaiting_reply',
    });
    await parkPendingAutomationExecution(
      args.automation.account_id,
      args.automation.user_id,
      {
        automationId: args.automation.id,
        contactId: args.contactId,
        logId: args.logId,
        parentStepId: args.parentStepId,
        branch: args.branch,
        nextStepPosition: step.position + 1,
        parkedStepId: step.id,
        context: args.context as unknown as Record<string, unknown>,
        runAt: new Date(Date.now() + REPLY_WAIT_MS),
        status: 'awaiting_reply',
      },
    );
  } catch (err) {
    throw new Error(
      tErr('parkForReplyFailed', {
        message: err instanceof Error ? err.message : String(err),
      }),
    );
  }
}

async function runStep(step: EmbeddedStep, args: ExecuteArgs): Promise<string> {
  switch (step.step_type) {
    case 'send_message': {
      const cfg = step.step_config as unknown as SendMessageStepConfig;
      if (!args.contactId) throw new Error(tErr('needsContact', { step: 'send_message' }));
      const text = interpolate(cfg.text, args);
      if (!text.trim()) throw new Error(tErr('emptyText'));
      const conversationId = await resolveConversationId(args);
      const { whatsapp_message_id } = await engineSendText({
        accountId: args.automation.account_id,
        userId: args.automation.user_id,
        conversationId,
        contactId: args.contactId,
        text,
      });
      return `sent via Meta (${whatsapp_message_id})`;
    }

    case 'send_buttons':
    case 'send_list': {
      const payload = step.step_config as unknown as SendButtonsStepConfig | SendListStepConfig;
      if (!args.contactId) throw new Error(tErr('needsContact', { step: step.step_type }));
      const check = validateInteractivePayload(payload);
      if (!check.ok) throw new Error(check.error);
      const conversationId = await resolveConversationId(args);
      const { whatsapp_message_id } = await engineSendInteractive({
        accountId: args.automation.account_id,
        userId: args.automation.user_id,
        conversationId,
        contactId: args.contactId,
        payload,
      });
      return `interactive sent via Meta (${whatsapp_message_id})`;
    }

    case 'send_template': {
      const cfg = step.step_config as unknown as SendTemplateStepConfig;
      if (!args.contactId) throw new Error(tErr('needsContact', { step: 'send_template' }));
      if (!cfg.template_name) throw new Error(tErr('needsTemplateName'));
      const conversationId = await resolveConversationId(args);
      const params = cfg.variables
        ? Object.keys(cfg.variables)
            .sort((a, b) => {
              const na = Number(a);
              const nb = Number(b);
              const aNum = Number.isFinite(na);
              const bNum = Number.isFinite(nb);
              if (aNum && bNum) return na - nb;
              if (aNum) return -1;
              if (bNum) return 1;
              return a.localeCompare(b);
            })
            .map((k) => String(cfg.variables![k]))
        : [];
      const { whatsapp_message_id } = await engineSendTemplate({
        accountId: args.automation.account_id,
        userId: args.automation.user_id,
        conversationId,
        contactId: args.contactId,
        templateName: cfg.template_name,
        language: cfg.language,
        params,
      });
      return `template sent via Meta (${whatsapp_message_id})`;
    }

    case 'add_tag': {
      const cfg = step.step_config as unknown as TagStepConfig;
      if (!args.contactId || !cfg.tag_id) {
        throw new Error(tErr('needsContactAndTag', { step: 'add_tag' }));
      }
      const { added } = await addContactTagAtomic(
        args.automation.account_id,
        args.contactId,
        cfg.tag_id,
      );
      if (!added) return `tag ${cfg.tag_id} already present`;

      const depth = getTagChainDepth(args.context);
      if (depth >= MAX_TAG_CHAIN_DEPTH) {
        console.warn('[automations] tag_added chain depth limit reached', {
          automationId: args.automation.id,
          contactId: args.contactId,
          tagId: cfg.tag_id,
          depth,
        });
        return `tag ${cfg.tag_id} added; tag_added dispatch skipped at depth ${depth}`;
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
      });
      return `tag ${cfg.tag_id} added and tag_added dispatched`;
    }

    case 'remove_tag': {
      const cfg = step.step_config as unknown as TagStepConfig;
      if (!args.contactId || !cfg.tag_id) {
        throw new Error(tErr('needsContactAndTag', { step: 'remove_tag' }));
      }
      await removeContactTagAtomic(
        args.automation.account_id,
        args.contactId,
        cfg.tag_id,
      );
      return `tag ${cfg.tag_id} removed`;
    }

    case 'assign_conversation': {
      const cfg = step.step_config as unknown as AssignConversationStepConfig;
      if (!args.contactId) throw new Error(tErr('needsContact', { step: 'assign_conversation' }));
      let agentId = cfg.agent_id;
      if (cfg.mode === 'round_robin') {
        const members = await listAccountMembers(args.automation.account_id, false);
        agentId = members[0]?.user_id;
      }
      if (!agentId) return 'no agent resolved';
      const convs = await listConversations(args.automation.account_id, {
        contactId: args.contactId,
        limit: 10,
      });
      for (const c of convs) {
        await updateConversation(args.automation.account_id, null, c.id, {
          assignedAgentId: agentId,
        });
      }
      return `assigned to ${agentId}`;
    }

    case 'update_contact_field': {
      const cfg = step.step_config as unknown as UpdateContactFieldStepConfig;
      if (!args.contactId) throw new Error(tErr('needsContact', { step: 'update_contact_field' }));
      const value = interpolate(cfg.value, args);

      if (cfg.field.startsWith('custom:')) {
        const customFieldId = cfg.field.slice('custom:'.length);
        if (!customFieldId) return `field ${cfg.field} not writable from automations`;
        const fields = await listCustomFields(args.automation.account_id);
        if (!fields.some((f) => f.id === customFieldId)) {
          return `field ${cfg.field} not writable from automations`;
        }
        await setContactCustomValues(args.automation.account_id, args.contactId, {
          [customFieldId]: value,
        });
        return 'custom field updated';
      }

      if (cfg.field === 'name' || cfg.field === 'email' || cfg.field === 'company') {
        await updateContact(args.automation.account_id, args.contactId, {
          [cfg.field]: value,
        });
        return `${cfg.field} updated`;
      }
      return `field ${cfg.field} not writable from automations`;
    }

    case 'create_deal': {
      const cfg = step.step_config as unknown as CreateDealStepConfig;
      if (!cfg.pipeline_id || !cfg.stage_id) throw new Error(tErr('needsPipelineStage'));
      const currency = await getAccountDefaultCurrency(args.automation.account_id);
      await createDeal(args.automation.account_id, args.automation.user_id, {
        pipelineId: cfg.pipeline_id,
        stageId: cfg.stage_id,
        contactId: args.contactId,
        title: interpolate(cfg.title, args),
        value: cfg.value ?? 0,
        currency,
        status: 'open',
      });
      return 'deal created';
    }

    case 'send_webhook': {
      const cfg = step.step_config as unknown as SendWebhookStepConfig;
      if (!cfg.url) throw new Error(tErr('needsUrl'));
      if (!(await isDeliverableUrl(cfg.url))) {
        throw new Error(tErr('destinationNotAllowed'));
      }
      const body = cfg.body_template
        ? interpolate(cfg.body_template, args)
        : JSON.stringify(args.context);
      const res = await pinnedFetch(cfg.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(cfg.headers ?? {}) },
        body,
        redirect: 'manual',
        signal: AbortSignal.timeout(10_000),
      }).catch((err: unknown) => {
        if (isBlockedDestinationError(err)) throw new Error(tErr('destinationNotAllowed'));
        throw err;
      });
      if (!res.ok) throw new Error(tErr('webhookStatus', { status: String(res.status) }));
      return `webhook ${res.status}`;
    }

    case 'close_conversation': {
      if (!args.contactId) throw new Error(tErr('needsContact', { step: 'close_conversation' }));
      const convs = await listConversations(args.automation.account_id, {
        contactId: args.contactId,
        limit: 10,
      });
      for (const c of convs) {
        await updateConversation(args.automation.account_id, null, c.id, {
          status: 'closed',
        });
      }
      return 'conversation closed';
    }

    default:
      return `unknown step: ${step.step_type}`;
  }
}

async function resolveConversationId(args: ExecuteArgs): Promise<string> {
  const fromCtx = args.context.conversation_id;
  if (fromCtx) {
    const conv = await getConversationById(args.automation.account_id, fromCtx);
    if (!conv) throw new Error(tErr('conversationNotInAccount'));
    return conv.id;
  }
  if (!args.contactId) throw new Error(tErr('noContactForConversation'));
  const convs = await listConversations(args.automation.account_id, {
    contactId: args.contactId,
    limit: 1,
  });
  if (!convs[0]?.id) {
    throw new Error(
      tErr(args.triggerEvent === 'tag_added' ? 'tagAddedNoConversation' : 'noConversation'),
    );
  }
  return convs[0].id;
}

const WORD_CHAR = '[\\p{L}\\p{N}_]';

export function matchesWholeWord(
  text: string,
  keyword: string,
  caseSensitive = false,
): boolean {
  if (!keyword) return false;
  const escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(
    `(?<!${WORD_CHAR})${escaped}(?!${WORD_CHAR})`,
    caseSensitive ? 'u' : 'iu',
  );
  return pattern.test(text);
}

export function triggerMatches(
  automation: Automation,
  ctx: AutomationContext | undefined,
): boolean {
  if (automation.trigger_type === 'keyword_match') {
    const cfg = automation.trigger_config as KeywordMatchTriggerConfig;
    if (!cfg?.keywords || cfg.keywords.length === 0) return false;
    const text = (ctx?.message_text ?? '').toString();
    if (!text) return false;
    if (cfg.match_type === 'word') {
      return cfg.keywords.some((raw) =>
        matchesWholeWord(text, raw, cfg.case_sensitive),
      );
    }
    const haystack = cfg.case_sensitive ? text : text.toLowerCase();
    return cfg.keywords.some((raw) => {
      const k = cfg.case_sensitive ? raw : raw.toLowerCase();
      return cfg.match_type === 'exact' ? haystack === k : haystack.includes(k);
    });
  }

  if (automation.trigger_type === 'interactive_reply') {
    const cfg = automation.trigger_config as InteractiveReplyTriggerConfig;
    const replyId = ctx?.interactive_reply_id;
    if (!replyId || !Array.isArray(cfg?.reply_ids) || cfg.reply_ids.length === 0) {
      return false;
    }
    return cfg.reply_ids.includes(replyId);
  }

  if (automation.trigger_type === 'tag_added') {
    const cfg = automation.trigger_config as TagTriggerConfig;
    const tagId = ctx?.tag_id;
    return Boolean(tagId && cfg?.tag_id && cfg.tag_id === tagId);
  }

  return true;
}

async function evaluateCondition(
  cfg: ConditionStepConfig,
  args: ExecuteArgs,
): Promise<boolean> {
  switch (cfg.subject) {
    case 'tag_presence': {
      if (!args.contactId || !cfg.operand) return false;
      const contact = await getContactById(args.automation.account_id, args.contactId);
      return Boolean(contact?.tag_ids?.includes(cfg.operand));
    }
    case 'contact_field': {
      if (!args.contactId || !cfg.operand || !(cfg.value ?? '').trim()) return false;
      const contact = await getContactById(args.automation.account_id, args.contactId);
      if (!contact) return false;
      const v = (contact as unknown as Record<string, unknown>)[cfg.operand];
      return v != null && String(v) === String(cfg.value);
    }
    case 'message_content': {
      const needle = (cfg.value ?? '').trim().toLowerCase();
      if (!needle) return false;
      const text = (args.context.message_text ?? '').toString();
      return text.toLowerCase().includes(needle);
    }
    case 'time_of_day':
      return isWithinTimeWindow(cfg.operand, new Date(), cfg.timezone);
    default:
      return false;
  }
}

function waitMs(cfg: WaitStepConfig): number {
  const unitMs = cfg.unit === 'days' ? 86_400_000 : cfg.unit === 'hours' ? 3_600_000 : 60_000;
  return Math.max(1_000, cfg.amount * unitMs);
}

function interpolate(s: string, args: ExecuteArgs): string {
  return s.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, key) => {
    const [ns, prop] = String(key).split('.');
    if (ns === 'message' && prop === 'text') return String(args.context.message_text ?? '');
    if (ns === 'vars' && prop) return String(args.context.vars?.[prop] ?? '');
    return ''
  });
}
