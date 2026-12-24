import { AccountConflictError } from '@/lib/db/repositories/account-errors';
import {
  addContactTagAtomic,
  getContactById,
  removeContactTagAtomic,
} from '@/lib/db/repositories/contact.repo';
import {
  advanceFlowRunOptimistic,
  appendFlowRunEvent,
  claimFlowRunFallbackTransition,
  createFlowRun,
  endFlowRun,
  getActiveFlowRunForContact,
  getFlowById,
  hasFlowRunReplyEvent,
  incrementFlowExecutionCount,
  listActiveFlows,
  markFlowRunTimedOut,
  setFlowRunLastPromptMessageId,
  updateFlowRunCurrentNodeKey,
  type FlowDto,
} from '@/lib/db/repositories/flow.repo';
import {
  getMessageByWamid,
  updateConversation,
} from '@/lib/db/repositories/inbox.repo';
import { runAutomationsForTrigger } from '@/lib/automations/engine';
import { MAX_TAG_CHAIN_DEPTH, getTagChainDepth } from '@/lib/contacts/tag-chain';
import {
  engineSendInteractiveButtons,
  engineSendInteractiveList,
  engineSendMedia,
  engineSendText,
} from './meta-send';
import { decideFallback, resolveFallbackPolicy } from './fallback';
import { checkRunTimeout, type RunTimeoutCheck } from './timeout';
import {
  type CollectInputNodeConfig,
  type ConditionNodeConfig,
  type DispatchInboundInput,
  type DispatchInboundResult,
  type FlowNodeRow,
  type FlowRow,
  type FlowRunRow,
  type ParsedInbound,
  type SendButtonsNodeConfig,
  type SendListNodeConfig,
  type SendMediaNodeConfig,
  type SendMessageNodeConfig,
  type SetTagNodeConfig,
  type StartNodeConfig,
  type KeywordTriggerConfig,
  AUTO_ADVANCING_NODE_TYPES,
  MAX_NODES_PER_ADVANCE,
} from './types';

// ============================================================
// Pure helpers — exported for direct unit testing.
// ============================================================

export function matchReplyId(
  node: { node_type: string; config: Record<string, unknown> },
  reply_id: string,
): string | null {
  if (node.node_type === 'send_buttons') {
    const cfg = node.config as unknown as SendButtonsNodeConfig;
    const hit = cfg.buttons?.find((b) => b.reply_id === reply_id);
    return hit?.next_node_key ?? null;
  }
  if (node.node_type === 'send_list') {
    const cfg = node.config as unknown as SendListNodeConfig;
    for (const section of cfg.sections ?? []) {
      const hit = section.rows?.find((r) => r.reply_id === reply_id);
      if (hit) return hit.next_node_key;
    }
    return null;
  }
  return null;
}

export function matchesKeywordTrigger(
  text: string,
  cfg: KeywordTriggerConfig,
): boolean {
  if (!text || !cfg.keywords?.length) return false;
  const matchType = cfg.match_type ?? 'contains';
  const haystack = cfg.case_sensitive ? text : text.toLowerCase();
  for (const raw of cfg.keywords) {
    if (!raw) continue;
    const needle = cfg.case_sensitive ? raw : raw.toLowerCase();
    if (matchType === 'exact' ? haystack === needle : haystack.includes(needle)) {
      return true;
    }
  }
  return false;
}

export function entryTriggerTexts(message: ParsedInbound): string[] {
  if (message.kind === 'text') return [message.text];
  return [...new Set([message.reply_title, message.reply_id])].filter(
    (v): v is string => Boolean(v && v.trim()),
  );
}

export function isAutoAdvancing(node_type: string): boolean {
  return AUTO_ADVANCING_NODE_TYPES.has(node_type);
}

export type ActiveRunClosure =
  | { kind: 'cancel'; reason: 'flow_not_active' | 'current_node_removed' }
  | { kind: 'fail'; reason: 'active_run_missing_current_node' }
  | { kind: 'timeout'; check: RunTimeoutCheck };

export function closureForActiveRun(args: {
  run: Pick<FlowRunRow, 'current_node_key' | 'last_advanced_at'>;
  flow: Pick<FlowRow, 'status' | 'fallback_policy'> | null;
  nodeKeys: ReadonlySet<string> | { has(key: string): boolean };
  now: Date;
}): ActiveRunClosure | null {
  if (!args.flow || args.flow.status !== 'active') {
    return { kind: 'cancel', reason: 'flow_not_active' };
  }
  const check = checkRunTimeout(
    args.run.last_advanced_at,
    args.flow.fallback_policy,
    args.now,
  );
  if (check.timedOut) return { kind: 'timeout', check };
  if (!args.run.current_node_key) {
    return { kind: 'fail', reason: 'active_run_missing_current_node' };
  }
  if (!args.nodeKeys.has(args.run.current_node_key)) {
    return { kind: 'cancel', reason: 'current_node_removed' };
  }
  return null;
}

export function isSuspending(node_type: string): boolean {
  return (
    node_type === 'send_buttons' ||
    node_type === 'send_list' ||
    node_type === 'collect_input'
  );
}

export function isTerminal(node_type: string): boolean {
  return node_type === 'handoff' || node_type === 'end';
}

export function evaluateConditionPredicate(args: {
  operator: ConditionNodeConfig['operator'];
  subjectValue: string | undefined;
  configValue: string | undefined;
}): boolean {
  switch (args.operator) {
    case 'present':
      return args.subjectValue !== undefined && args.subjectValue !== '';
    case 'absent':
      return args.subjectValue === undefined || args.subjectValue === '';
    case 'equals':
      if (args.subjectValue === undefined) return false;
      return args.subjectValue === (args.configValue ?? '');
    case 'contains':
      if (args.subjectValue === undefined) return false;
      return args.subjectValue.includes(args.configValue ?? '');
  }
}

// ============================================================
// DTO adaptation helpers
// ============================================================

function toFlowRow(dto: FlowDto): FlowRow {
  return dto as unknown as FlowRow;
}

function buildNodesMap(flow: FlowDto): Map<string, FlowNodeRow> {
  const map = new Map<string, FlowNodeRow>();
  for (const n of flow.nodes ?? []) {
    map.set(n.node_key, {
      id: n.id,
      flow_id: flow.id,
      node_key: n.node_key,
      node_type: n.node_type,
      position_x: n.position_x,
      position_y: n.position_y,
      config: n.config ?? {},
    } as unknown as FlowNodeRow);
  }
  return map;
}

function toFlowRunRow(doc: {
  _id?: string;
  id?: string;
  accountId: string;
  flowId: string;
  userId: string;
  contactId?: string | null;
  conversationId?: string | null;
  status: string;
  currentNodeKey?: string | null;
  vars?: Record<string, unknown>;
  repromptCount?: number;
  transitionSeq?: number;
  lastPromptMessageId?: string | null;
  startedAt?: Date;
  lastAdvancedAt?: Date;
  endedAt?: Date | null;
  endReason?: string | null;
}): FlowRunRow {
  return {
    id: (doc.id ?? doc._id) as string,
    account_id: doc.accountId,
    flow_id: doc.flowId,
    user_id: doc.userId,
    contact_id: doc.contactId ?? null,
    conversation_id: doc.conversationId ?? null,
    status: doc.status as FlowRunRow['status'],
    current_node_key: doc.currentNodeKey ?? null,
    vars: doc.vars ?? {},
    reprompt_count: doc.repromptCount ?? 0,
    transition_seq: doc.transitionSeq ?? 0,
    last_prompt_message_id: doc.lastPromptMessageId ?? null,
    started_at: doc.startedAt ? doc.startedAt.toISOString() : new Date().toISOString(),
    last_advanced_at: doc.lastAdvancedAt
      ? doc.lastAdvancedAt.toISOString()
      : new Date().toISOString(),
    ended_at: doc.endedAt ? doc.endedAt.toISOString() : null,
    end_reason: doc.endReason ?? null,
  } as FlowRunRow;
}

async function logEvent(
  accountId: string,
  flowRunId: string,
  event_type:
    | 'started'
    | 'node_entered'
    | 'message_sent'
    | 'reply_received'
    | 'fallback_fired'
    | 'handoff'
    | 'timeout'
    | 'error'
    | 'completed',
  node_key: string | null,
  payload: Record<string, unknown> = {},
): Promise<void> {
  try {
    await appendFlowRunEvent(accountId, flowRunId, {
      eventType: event_type,
      nodeKey: node_key,
      payload,
    });
  } catch (err) {
    console.error('[flows] logEvent error:', err instanceof Error ? err.message : err);
  }
}

async function findEntryFlow(
  accountId: string,
  message: ParsedInbound,
  isFirstInbound: boolean,
): Promise<FlowDto | null> {
  const candidates = entryTriggerTexts(message);
  const flows = await listActiveFlows(accountId);

  for (const flow of flows) {
    if (flow.trigger_type === 'keyword') {
      const cfg = flow.trigger_config as unknown as KeywordTriggerConfig;
      if (candidates.some((text) => matchesKeywordTrigger(text, cfg))) {
        return flow;
      }
    } else if (flow.trigger_type === 'first_inbound_message' && isFirstInbound) {
      return flow;
    }
  }
  return null;
}

// ============================================================
// Node executors
// ============================================================

async function sendButtonsAndSuspend(
  run: FlowRunRow,
  node: FlowNodeRow,
): Promise<{ outcome: 'advanced'; node_key: string }> {
  const cfg = node.config as unknown as SendButtonsNodeConfig;
  const { whatsapp_message_id } = await engineSendInteractiveButtons({
    accountId: run.account_id,
    userId: run.user_id,
    conversationId: run.conversation_id!,
    contactId: run.contact_id!,
    bodyText: interpolateVars(cfg.text, run.vars),
    headerText: interpolateOptionalVars(cfg.header_text, run.vars),
    footerText: interpolateOptionalVars(cfg.footer_text, run.vars),
    buttons: cfg.buttons.map((b) => ({
      id: b.reply_id,
      title: interpolateVars(b.title, run.vars),
    })),
  });
  await logEvent(run.account_id, run.id, 'message_sent', node.node_key, {
    node_type: 'send_buttons',
    whatsapp_message_id,
  });
  const msg = await getMessageByWamid(run.account_id, whatsapp_message_id);
  await setFlowRunLastPromptMessageId(run.account_id, run.id, msg?.id ?? null);
  return { outcome: 'advanced', node_key: node.node_key };
}

async function sendListAndSuspend(
  run: FlowRunRow,
  node: FlowNodeRow,
): Promise<{ outcome: 'advanced'; node_key: string }> {
  const cfg = node.config as unknown as SendListNodeConfig;
  const { whatsapp_message_id } = await engineSendInteractiveList({
    accountId: run.account_id,
    userId: run.user_id,
    conversationId: run.conversation_id!,
    contactId: run.contact_id!,
    bodyText: interpolateVars(cfg.text, run.vars),
    buttonLabel: interpolateVars(cfg.button_label, run.vars),
    headerText: interpolateOptionalVars(cfg.header_text, run.vars),
    footerText: interpolateOptionalVars(cfg.footer_text, run.vars),
    sections: cfg.sections.map((s) => ({
      title: interpolateOptionalVars(s.title, run.vars),
      rows: s.rows.map((r) => ({
        id: r.reply_id,
        title: interpolateVars(r.title, run.vars),
        description: interpolateOptionalVars(r.description, run.vars),
      })),
    })),
  });
  await logEvent(run.account_id, run.id, 'message_sent', node.node_key, {
    node_type: 'send_list',
    whatsapp_message_id,
  });
  const msg = await getMessageByWamid(run.account_id, whatsapp_message_id);
  await setFlowRunLastPromptMessageId(run.account_id, run.id, msg?.id ?? null);
  return { outcome: 'advanced', node_key: node.node_key };
}

async function executeHandoff(run: FlowRunRow, node: FlowNodeRow): Promise<void> {
  const cfg = node.config as { assign_to?: string; note?: string };
  if (run.conversation_id) {
    await updateConversation(run.account_id, null, run.conversation_id, {
      status: 'pending',
      ...(cfg.assign_to ? { assignedAgentId: cfg.assign_to } : {}),
    });
  }
  await logEvent(run.account_id, run.id, 'handoff', node.node_key, {
    note: cfg.note ?? null,
    assigned_to: cfg.assign_to ?? null,
  });
  await endFlowRun(run.account_id, run.id, 'handed_off', 'handoff_node');
}

async function evaluateConditionNode(
  run: FlowRunRow,
  cfg: ConditionNodeConfig,
): Promise<boolean> {
  let subjectValue: string | undefined;
  if (cfg.subject === 'var') {
    const v = run.vars[cfg.subject_key];
    subjectValue = typeof v === 'string' ? v : v === undefined ? undefined : String(v);
  } else if (cfg.subject === 'tag') {
    const contact = run.contact_id
      ? await getContactById(run.account_id, run.contact_id)
      : null;
    subjectValue = contact?.tag_ids?.includes(cfg.subject_key)
      ? cfg.subject_key
      : undefined;
  } else {
    const ALLOWED = ['name', 'email', 'phone', 'company'] as const;
    type AllowedField = (typeof ALLOWED)[number];
    if (!ALLOWED.includes(cfg.subject_key as AllowedField)) {
      throw new Error(`unsupported contact_field: ${cfg.subject_key}`);
    }
    const contact = run.contact_id
      ? await getContactById(run.account_id, run.contact_id)
      : null;
    const raw = (contact as unknown as Record<string, unknown> | null)?.[cfg.subject_key];
    subjectValue = typeof raw === 'string' && raw.length > 0 ? raw : undefined;
  }
  return evaluateConditionPredicate({
    operator: cfg.operator,
    subjectValue,
    configValue: cfg.value,
  });
}

function interpolateVars(template: string, vars: Record<string, unknown>): string {
  if (!template) return '';
  return template.replace(/\{\{vars\.([a-zA-Z0-9_]+)\}\}/g, (_, key) => {
    const v = vars[key];
    return v === undefined || v === null ? '' : String(v);
  });
}

function interpolateOptionalVars(
  template: string | undefined,
  vars: Record<string, unknown>,
): string | undefined {
  return template === undefined || template === null
    ? undefined
    : interpolateVars(template, vars);
}

// ============================================================
// Advance loop
// ============================================================

async function advanceFromNodeKey(
  run: FlowRunRow,
  startNodeKey: string,
  nodes: Map<string, FlowNodeRow>,
): Promise<{ outcome: 'advanced' | 'completed' | 'handed_off' }> {
  let currentKey: string | null = startNodeKey;
  for (let safety = 0; safety < MAX_NODES_PER_ADVANCE; safety += 1) {
    if (!currentKey) {
      await logEvent(run.account_id, run.id, 'error', null, {
        reason: 'next_node_key was null mid-advance',
      });
      await endFlowRun(run.account_id, run.id, 'failed', 'missing_next_node');
      return { outcome: 'completed' };
    }
    const node: FlowNodeRow | null = nodes.get(currentKey) ?? null;
    if (!node) {
      await logEvent(run.account_id, run.id, 'error', currentKey, {
        reason: 'node_not_found',
      });
      await endFlowRun(run.account_id, run.id, 'failed', 'node_not_found');
      return { outcome: 'completed' };
    }
    await logEvent(run.account_id, run.id, 'node_entered', node.node_key, {
      node_type: node.node_type,
    });

    if (node.node_type === 'start') {
      currentKey = (node.config as unknown as StartNodeConfig).next_node_key;
      continue;
    }
    if (node.node_type === 'send_message') {
      const cfg = node.config as unknown as SendMessageNodeConfig;
      try {
        const { whatsapp_message_id } = await engineSendText({
          accountId: run.account_id,
          userId: run.user_id,
          conversationId: run.conversation_id!,
          contactId: run.contact_id!,
          text: interpolateVars(cfg.text, run.vars),
        });
        await logEvent(run.account_id, run.id, 'message_sent', node.node_key, {
          node_type: 'send_message',
          whatsapp_message_id,
        });
      } catch (err) {
        await logEvent(run.account_id, run.id, 'error', node.node_key, {
          reason: 'send_text_failed',
          detail: err instanceof Error ? err.message : String(err),
        });
        await endFlowRun(run.account_id, run.id, 'failed', 'send_text_failed');
        return { outcome: 'completed' };
      }
      currentKey = cfg.next_node_key;
      continue;
    }
    if (node.node_type === 'send_media') {
      const cfg = node.config as unknown as SendMediaNodeConfig;
      try {
        const { whatsapp_message_id } = await engineSendMedia({
          accountId: run.account_id,
          userId: run.user_id,
          conversationId: run.conversation_id!,
          contactId: run.contact_id!,
          kind: cfg.media_type,
          link: cfg.media_url,
          caption: cfg.caption ? interpolateVars(cfg.caption, run.vars) : undefined,
          filename: cfg.filename,
        });
        await logEvent(run.account_id, run.id, 'message_sent', node.node_key, {
          node_type: 'send_media',
          media_type: cfg.media_type,
          whatsapp_message_id,
        });
      } catch (err) {
        await logEvent(run.account_id, run.id, 'error', node.node_key, {
          reason: 'send_media_failed',
          detail: err instanceof Error ? err.message : String(err),
        });
        await endFlowRun(run.account_id, run.id, 'failed', 'send_media_failed');
        return { outcome: 'completed' };
      }
      currentKey = cfg.next_node_key;
      continue;
    }
    if (node.node_type === 'collect_input') {
      const cfg = node.config as unknown as CollectInputNodeConfig;
      try {
        const { whatsapp_message_id } = await engineSendText({
          accountId: run.account_id,
          userId: run.user_id,
          conversationId: run.conversation_id!,
          contactId: run.contact_id!,
          text: interpolateVars(cfg.prompt_text, run.vars),
        });
        await logEvent(run.account_id, run.id, 'message_sent', node.node_key, {
          node_type: 'collect_input',
          whatsapp_message_id,
        });
        const msg = await getMessageByWamid(run.account_id, whatsapp_message_id);
        await setFlowRunLastPromptMessageId(run.account_id, run.id, msg?.id ?? null);
      } catch (err) {
        await logEvent(run.account_id, run.id, 'error', node.node_key, {
          reason: 'collect_input_prompt_failed',
          detail: err instanceof Error ? err.message : String(err),
        });
        await endFlowRun(
          run.account_id,
          run.id,
          'failed',
          'collect_input_prompt_failed',
        );
        return { outcome: 'completed' };
      }
      const advanced = await updateFlowRunCurrentNodeKey(
        run.account_id,
        run.id,
        run.current_node_key,
        node.node_key,
      );
      if (!advanced) {
        await logEvent(run.account_id, run.id, 'error', node.node_key, {
          reason: 'lost_race_during_advance',
        });
      }
      return { outcome: 'advanced' };
    }
    if (node.node_type === 'condition') {
      const cfg = node.config as unknown as ConditionNodeConfig;
      let branch: 'true' | 'false';
      try {
        branch = (await evaluateConditionNode(run, cfg)) ? 'true' : 'false';
      } catch (err) {
        await logEvent(run.account_id, run.id, 'error', node.node_key, {
          reason: 'condition_evaluation_failed',
          detail: err instanceof Error ? err.message : String(err),
        });
        await endFlowRun(
          run.account_id,
          run.id,
          'failed',
          'condition_evaluation_failed',
        );
        return { outcome: 'completed' };
      }
      currentKey = branch === 'true' ? cfg.true_next : cfg.false_next;
      await logEvent(run.account_id, run.id, 'node_entered', node.node_key, {
        condition_result: branch,
        advancing_to: currentKey,
      });
      continue;
    }
    if (node.node_type === 'set_tag') {
      const cfg = node.config as unknown as SetTagNodeConfig;
      try {
        if (cfg.mode === 'add') {
          const { added } = await addContactTagAtomic(
            run.account_id,
            run.contact_id!,
            cfg.tag_id,
          );
          if (added) {
            const depth = getTagChainDepth({ vars: run.vars });
            if (depth < MAX_TAG_CHAIN_DEPTH) {
              await runAutomationsForTrigger({
                accountId: run.account_id,
                triggerType: 'tag_added',
                contactId: run.contact_id!,
                context: {
                  conversation_id: run.conversation_id ?? undefined,
                  tag_id: cfg.tag_id,
                  vars: { ...run.vars, _tag_chain_depth: depth + 1 },
                },
              });
            }
          }
        } else {
          await removeContactTagAtomic(run.account_id, run.contact_id!, cfg.tag_id);
        }
      } catch (err) {
        await logEvent(run.account_id, run.id, 'error', node.node_key, {
          reason: 'set_tag_failed',
          detail: err instanceof Error ? err.message : String(err),
        });
      }
      currentKey = cfg.next_node_key;
      continue;
    }
    if (node.node_type === 'send_buttons') {
      try {
        await sendButtonsAndSuspend(run, node);
      } catch (err) {
        await logEvent(run.account_id, run.id, 'error', node.node_key, {
          reason: 'send_buttons_failed',
          detail: err instanceof Error ? err.message : String(err),
        });
        await endFlowRun(run.account_id, run.id, 'failed', 'send_buttons_failed');
        return { outcome: 'completed' };
      }
      const advanced = await updateFlowRunCurrentNodeKey(
        run.account_id,
        run.id,
        run.current_node_key,
        node.node_key,
      );
      if (!advanced) {
        await logEvent(run.account_id, run.id, 'error', node.node_key, {
          reason: 'lost_race_during_advance',
        });
      }
      return { outcome: 'advanced' };
    }
    if (node.node_type === 'send_list') {
      try {
        await sendListAndSuspend(run, node);
      } catch (err) {
        await logEvent(run.account_id, run.id, 'error', node.node_key, {
          reason: 'send_list_failed',
          detail: err instanceof Error ? err.message : String(err),
        });
        await endFlowRun(run.account_id, run.id, 'failed', 'send_list_failed');
        return { outcome: 'completed' };
      }
      const advanced = await updateFlowRunCurrentNodeKey(
        run.account_id,
        run.id,
        run.current_node_key,
        node.node_key,
      );
      if (!advanced) {
        await logEvent(run.account_id, run.id, 'error', node.node_key, {
          reason: 'lost_race_during_advance',
        });
      }
      return { outcome: 'advanced' };
    }
    if (node.node_type === 'handoff') {
      await executeHandoff(run, node);
      return { outcome: 'handed_off' };
    }
    if (node.node_type === 'end') {
      await logEvent(run.account_id, run.id, 'completed', node.node_key);
      await endFlowRun(run.account_id, run.id, 'completed', 'end_node');
      return { outcome: 'completed' };
    }
    await logEvent(run.account_id, run.id, 'error', node.node_key, {
      reason: `unknown_node_type:${node.node_type}`,
    });
    await endFlowRun(run.account_id, run.id, 'failed', 'unknown_node_type');
    return { outcome: 'completed' };
  }
  await logEvent(run.account_id, run.id, 'error', currentKey, {
    reason: 'advance_loop_safety_break',
  });
  await endFlowRun(run.account_id, run.id, 'failed', 'advance_loop_overflow');
  return { outcome: 'completed' };
}

async function claimReplyTransition(
  run: FlowRunRow,
  nextNodeKey: string,
  extra?: { vars?: Record<string, unknown> },
): Promise<boolean> {
  if (run.current_node_key === null) return false;
  const expectedSeq = run.transition_seq ?? 0;
  const updated = await advanceFlowRunOptimistic(run.account_id, run.id, expectedSeq, {
    currentNodeKey: nextNodeKey,
    repromptCount: 0,
    ...(extra?.vars ? { vars: extra.vars } : {}),
  });
  if (!updated) return false;
  run.current_node_key = nextNodeKey;
  run.transition_seq = expectedSeq + 1;
  run.reprompt_count = 0;
  return true;
}

async function closeActiveRun(
  run: FlowRunRow,
  closure: ActiveRunClosure,
  now: Date,
): Promise<void> {
  if (closure.kind === 'timeout') {
    await markFlowRunTimedOut(
      run.account_id,
      run.id,
      'timed_out_on_reply',
      {
        age_hours: Math.round(closure.check.ageHours * 10) / 10,
        policy_hours: closure.check.policyHours,
      },
      now,
    );
    return;
  }
  await endFlowRun(
    run.account_id,
    run.id,
    closure.kind === 'cancel' ? 'cancelled' : 'failed',
    closure.reason,
  );
}

// ============================================================
// Public entry point
// ============================================================

export async function dispatchInboundToFlows(
  input: DispatchInboundInput & { isFirstInboundMessage: boolean },
): Promise<DispatchInboundResult> {
  let ownedRunId: string | null = null;
  try {
    const activeDoc = await getActiveFlowRunForContact(
      input.accountId,
      input.contactId,
    );

    if (activeDoc) {
      const activeRun = toFlowRunRow(activeDoc);
      ownedRunId = activeRun.id;

      const dupe = await hasFlowRunReplyEvent(
        input.accountId,
        input.contactId,
        input.message.meta_message_id,
      );
      if (dupe) {
        return {
          consumed: true,
          flow_run_id: activeRun.id,
          outcome: 'duplicate_inbound_ignored',
        };
      }

      const flowDto = await getFlowById(input.accountId, activeRun.flow_id);
      const nodes = flowDto ? buildNodesMap(flowDto) : new Map<string, FlowNodeRow>();
      const now = new Date();
      const closure = closureForActiveRun({
        run: activeRun,
        flow: flowDto ? toFlowRow(flowDto) : null,
        nodeKeys: nodes,
        now,
      });

      if (!closure) {
        return handleReplyForActiveRun(
          activeRun,
          toFlowRow(flowDto!),
          input.message,
          nodes,
        );
      }
      await closeActiveRun(activeRun, closure, now);
      ownedRunId = null;
    }

    const flowDto = await findEntryFlow(
      input.accountId,
      input.message,
      input.isFirstInboundMessage,
    );
    if (!flowDto || !flowDto.entry_node_id) {
      return { consumed: false, outcome: 'no_match' };
    }
    const nodes = buildNodesMap(flowDto);
    return startNewRun(flowDto, input, nodes);
  } catch (err) {
    console.error(
      '[flows] dispatchInboundToFlows threw:',
      err instanceof Error ? err.message : err,
    );
    if (ownedRunId) {
      return { consumed: true, flow_run_id: ownedRunId, outcome: 'run_error' };
    }
    return { consumed: false, outcome: 'no_match' };
  }
}

async function handleReplyForActiveRun(
  run: FlowRunRow,
  flow: FlowRow,
  message: ParsedInbound,
  nodes: Map<string, FlowNodeRow>,
): Promise<DispatchInboundResult> {
  await logEvent(run.account_id, run.id, 'reply_received', run.current_node_key, {
    meta_message_id: message.meta_message_id,
    reply_kind: message.kind,
    reply_id: message.kind === 'interactive_reply' ? message.reply_id : null,
    text_length: message.kind === 'text' ? message.text.length : null,
  });

  const currentNode = nodes.get(run.current_node_key!)!;

  let matched: string | null = null;
  if (
    message.kind === 'interactive_reply' &&
    (currentNode.node_type === 'send_buttons' ||
      currentNode.node_type === 'send_list')
  ) {
    matched = matchReplyId(currentNode, message.reply_id);
  } else if (
    message.kind === 'text' &&
    currentNode.node_type === 'collect_input'
  ) {
    const cfg = currentNode.config as unknown as CollectInputNodeConfig;
    const captured = message.text.trim();
    if (captured.length > 0 && cfg.var_key && cfg.next_node_key) {
      const newVars = { ...run.vars, [cfg.var_key]: captured };
      if (!(await claimReplyTransition(run, cfg.next_node_key, { vars: newVars }))) {
        return lostReplyRace(run, currentNode.node_key);
      }
      run.vars = newVars;
      await logEvent(run.account_id, run.id, 'node_entered', currentNode.node_key, {
        captured_key: cfg.var_key,
        captured_length: captured.length,
      });
      const outcome = await advanceFromNodeKey(run, cfg.next_node_key, nodes);
      return { consumed: true, flow_run_id: run.id, outcome: outcome.outcome };
    }
  }

  if (matched) {
    if (!(await claimReplyTransition(run, matched))) {
      return lostReplyRace(run, currentNode.node_key);
    }
    const outcome = await advanceFromNodeKey(run, matched, nodes);
    return {
      consumed: true,
      flow_run_id: run.id,
      outcome: outcome.outcome,
    };
  }

  const policy = resolveFallbackPolicy(flow.fallback_policy);
  const newReprompts = run.reprompt_count + 1;
  const action = decideFallback({ policy, reprompt_count: newReprompts });
  if (action.type === 'ignore') {
    await logEvent(run.account_id, run.id, 'fallback_fired', run.current_node_key, {
      action: action.type,
      reprompt_count: newReprompts,
    });
    return { consumed: false, flow_run_id: run.id, outcome: 'no_match' };
  }

  const claimed = await claimFlowRunFallbackTransition(
    run.account_id,
    run.id,
    run.current_node_key!,
    run.transition_seq ?? 0,
    action.type === 'reprompt'
      ? { repromptCount: newReprompts }
      : {
          repromptCount: newReprompts,
          status: action.type === 'handoff' ? 'handed_off' : 'completed',
          endedAt: new Date(),
          endReason:
            action.type === 'handoff'
              ? 'fallback_exhausted'
              : 'fallback_exhausted_end',
        },
  );
  if (!claimed) {
    return lostReplyRace(run, currentNode.node_key);
  }
  run.transition_seq = (run.transition_seq ?? 0) + 1;
  run.reprompt_count = newReprompts;

  await logEvent(run.account_id, run.id, 'fallback_fired', run.current_node_key, {
    action: action.type,
    reprompt_count: newReprompts,
  });

  if (action.type === 'reprompt') {
    try {
      if (currentNode.node_type === 'send_buttons') {
        await sendButtonsAndSuspend(run, currentNode);
      } else if (currentNode.node_type === 'send_list') {
        await sendListAndSuspend(run, currentNode);
      } else if (currentNode.node_type === 'collect_input') {
        const cfg = currentNode.config as unknown as CollectInputNodeConfig;
        await engineSendText({
          accountId: run.account_id,
          userId: run.user_id,
          conversationId: run.conversation_id!,
          contactId: run.contact_id!,
          text: interpolateVars(cfg.prompt_text, run.vars),
        });
      }
    } catch (err) {
      await logEvent(run.account_id, run.id, 'error', currentNode.node_key, {
        reason: 'reprompt_send_failed',
        detail: err instanceof Error ? err.message : String(err),
      });
    }
    return { consumed: true, flow_run_id: run.id, outcome: 'fallback_fired' };
  }
  if (action.type === 'handoff') {
    if (run.conversation_id) {
      await updateConversation(run.account_id, null, run.conversation_id, {
        status: 'pending',
      });
    }
    await logEvent(run.account_id, run.id, 'handoff', run.current_node_key, {
      reason: 'fallback_exhausted',
    });
    return { consumed: true, flow_run_id: run.id, outcome: 'handed_off' };
  }
  return { consumed: true, flow_run_id: run.id, outcome: 'completed' };
}

async function lostReplyRace(
  run: FlowRunRow,
  nodeKey: string,
): Promise<DispatchInboundResult> {
  await logEvent(run.account_id, run.id, 'error', nodeKey, {
    reason: 'lost_race_during_reply',
  });
  return {
    consumed: true,
    flow_run_id: run.id,
    outcome: 'duplicate_inbound_ignored',
  };
}

async function startNewRun(
  flow: FlowDto,
  input: DispatchInboundInput,
  nodes: Map<string, FlowNodeRow>,
): Promise<DispatchInboundResult> {
  let created;
  try {
    created = await createFlowRun(flow.account_id, flow.user_id, {
      flowId: flow.id,
      contactId: input.contactId,
      conversationId: input.conversationId,
      currentNodeKey: flow.entry_node_id,
    });
  } catch (err) {
    if (err instanceof AccountConflictError) {
      return { consumed: true, outcome: 'duplicate_inbound_ignored' };
    }
    console.error('[flows] startNewRun insert error:', err);
    return { consumed: false, outcome: 'no_match' };
  }

  const run = toFlowRunRow(created);
  await logEvent(run.account_id, run.id, 'started', flow.entry_node_id, {
    flow_id: flow.id,
    trigger_type: flow.trigger_type,
    meta_message_id: input.message.meta_message_id,
  });

  try {
    await incrementFlowExecutionCount(flow.account_id, flow.id);
  } catch (err) {
    console.error(
      '[flows] execution_count error:',
      err instanceof Error ? err.message : err,
    );
  }

  const outcome = await advanceFromNodeKey(run, flow.entry_node_id!, nodes);
  return {
    consumed: true,
    flow_run_id: run.id,
    outcome: outcome.outcome === 'advanced' ? 'started' : outcome.outcome,
  };
}
