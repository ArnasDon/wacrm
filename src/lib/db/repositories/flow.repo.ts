import { connectDb } from '../mongoose';
import { isMongoDuplicateKeyError, newUuid } from '../schema-helpers';
import { withTransaction } from '../transaction';
import {
  ContactModel,
  FlowModel,
  FlowRunEventModel,
  FlowRunModel,
  type FlowNodeType,
  type FlowRunEventType,
  type FlowRunStatus,
  type FlowStatus,
  type FlowTriggerType,
  type IFlow,
  type IFlowNode,
  type IFlowRun,
  type IFlowRunEvent,
} from '../models';
import { AccountConflictError } from './account-errors';
import { assertAccountId, deleteFlowWithIntegrity } from './integrity';

export interface FlowNodeInput {
  id?: string; // Keep existing node ID stable when provided!
  nodeKey: string;
  nodeType: FlowNodeType;
  config?: Record<string, unknown>;
  positionX?: number;
  positionY?: number;
}

export interface FlowDto {
  id: string;
  account_id: string;
  user_id: string;
  name: string;
  description: string | null;
  status: FlowStatus;
  trigger_type: FlowTriggerType;
  trigger_config: Record<string, unknown>;
  entry_node_id: string | null;
  fallback_policy: Record<string, unknown>;
  execution_count: number;
  last_executed_at: string | null;
  nodes: Array<{
    id: string;
    node_key: string;
    node_type: FlowNodeType;
    config: Record<string, unknown>;
    position_x: number;
    position_y: number;
    created_at: string;
  }>;
  created_at: string;
  updated_at: string;
}

export function toFlowDto(doc: IFlow): FlowDto {
  return {
    id: doc._id,
    account_id: doc.accountId,
    user_id: doc.userId,
    name: doc.name,
    description: doc.description ?? null,
    status: doc.status,
    trigger_type: doc.triggerType,
    trigger_config: doc.triggerConfig ?? {},
    entry_node_id: doc.entryNodeId ?? null,
    fallback_policy: doc.fallbackPolicy ?? {},
    execution_count: doc.executionCount,
    last_executed_at: doc.lastExecutedAt ? doc.lastExecutedAt.toISOString() : null,
    nodes: (doc.nodes ?? []).map((n: IFlowNode) => ({
      id: n._id,
      node_key: n.nodeKey,
      node_type: n.nodeType,
      config: n.config ?? {},
      position_x: n.positionX,
      position_y: n.positionY,
      created_at: n.createdAt.toISOString(),
    })),
    created_at: doc.createdAt.toISOString(),
    updated_at: doc.updatedAt.toISOString(),
  };
}

function normalizeNodes(nodes: FlowNodeInput[]): IFlowNode[] {
  const now = new Date();
  return nodes.map((n) => ({
    _id: n.id && n.id.trim() ? n.id : newUuid(),
    nodeKey: n.nodeKey,
    nodeType: n.nodeType,
    config: n.config ?? {},
    positionX: n.positionX ?? 0,
    positionY: n.positionY ?? 0,
    createdAt: now,
  }));
}

export async function listFlows(accountId: string): Promise<FlowDto[]> {
  assertAccountId(accountId);
  await connectDb();
  const rows = await FlowModel.find({ accountId }).sort({ createdAt: -1 }).lean();
  return rows.map(toFlowDto);
}

export async function getFlowById(accountId: string, flowId: string): Promise<FlowDto | null> {
  assertAccountId(accountId);
  await connectDb();
  const doc = await FlowModel.findOne({ _id: flowId, accountId }).lean();
  return doc ? toFlowDto(doc) : null;
}

export async function createFlow(
  accountId: string,
  userId: string,
  input: {
    name: string;
    description?: string | null;
    status?: FlowStatus;
    triggerType: FlowTriggerType;
    triggerConfig?: Record<string, unknown>;
    entryNodeId?: string | null;
    fallbackPolicy?: Record<string, unknown>;
    nodes?: FlowNodeInput[];
  },
): Promise<FlowDto> {
  assertAccountId(accountId);
  await connectDb();
  const doc = await FlowModel.create({
    _id: newUuid(),
    accountId,
    userId,
    name: input.name,
    description: input.description ?? null,
    status: input.status ?? 'draft',
    triggerType: input.triggerType,
    triggerConfig: input.triggerConfig ?? {},
    entryNodeId: input.entryNodeId ?? null,
    ...(input.fallbackPolicy ? { fallbackPolicy: input.fallbackPolicy } : {}),
    nodes: input.nodes ? normalizeNodes(input.nodes) : [],
  });
  return toFlowDto(doc);
}

/**
 * Replaces public.replace_flow_graph + replace_flow_nodes RPCs (migrations 052 / 058).
 * Atomically updates embedded `flows.nodes[]` and flow metadata, AND cancels any active
 * `flow_runs` whose `currentNodeKey` no longer exists in the updated node set.
 */
export async function replaceFlowGraph(
  accountId: string,
  flowId: string,
  nodes: FlowNodeInput[],
  flowPatch: Partial<{
    name: string;
    description: string | null;
    triggerType: FlowTriggerType;
    triggerConfig: Record<string, unknown>;
    entryNodeId: string | null;
    fallbackPolicy: Record<string, unknown>;
  }> = {},
): Promise<{ flow: FlowDto; cancelledRuns: number } | null> {
  assertAccountId(accountId);
  return withTransaction(async (session) => {
    const normalizedNodes = normalizeNodes(nodes);
    const set: Record<string, unknown> = { nodes: normalizedNodes };
    if (flowPatch.name !== undefined) set.name = flowPatch.name;
    if (flowPatch.description !== undefined) set.description = flowPatch.description;
    if (flowPatch.triggerType !== undefined) set.triggerType = flowPatch.triggerType;
    if (flowPatch.triggerConfig !== undefined) set.triggerConfig = flowPatch.triggerConfig;
    if (flowPatch.entryNodeId !== undefined) set.entryNodeId = flowPatch.entryNodeId;
    if (flowPatch.fallbackPolicy !== undefined) set.fallbackPolicy = flowPatch.fallbackPolicy;

    const updated = await FlowModel.findOneAndUpdate(
      { _id: flowId, accountId },
      { $set: set },
      { session, returnDocument: 'after', runValidators: true },
    ).lean();
    if (!updated) return null;

    const validKeys = normalizedNodes.map((n) => n.nodeKey);
    const cancelRes = await FlowRunModel.updateMany(
      {
        accountId,
        flowId,
        status: 'active',
        currentNodeKey: { $nin: validKeys },
      },
      {
        $set: {
          status: 'cancelled',
          endedAt: new Date(),
          endReason: 'current_node_removed',
        },
        $inc: { transitionSeq: 1 },
      },
      { session },
    );

    return {
      flow: toFlowDto(updated),
      cancelledRuns: cancelRes.modifiedCount,
    };
  });
}

export async function deleteFlow(accountId: string, flowId: string): Promise<boolean> {
  assertAccountId(accountId);
  await connectDb();
  return deleteFlowWithIntegrity(accountId, flowId);
}

export async function updateFlowHeader(
  accountId: string,
  flowId: string,
  patch: Partial<{
    name: string;
    description: string | null;
    triggerType: FlowTriggerType;
    triggerConfig: Record<string, unknown>;
    entryNodeId: string | null;
    fallbackPolicy: Record<string, unknown>;
  }>,
): Promise<FlowDto | null> {
  assertAccountId(accountId);
  await connectDb();
  const set: Record<string, unknown> = {};
  if (patch.name !== undefined) set.name = patch.name;
  if (patch.description !== undefined) set.description = patch.description;
  if (patch.triggerType !== undefined) set.triggerType = patch.triggerType;
  if (patch.triggerConfig !== undefined) set.triggerConfig = patch.triggerConfig;
  if (patch.entryNodeId !== undefined) set.entryNodeId = patch.entryNodeId;
  if (patch.fallbackPolicy !== undefined) set.fallbackPolicy = patch.fallbackPolicy;

  const updated = await FlowModel.findOneAndUpdate(
    { _id: flowId, accountId },
    { $set: set },
    { returnDocument: 'after', runValidators: true },
  ).lean();
  return updated ? toFlowDto(updated) : null;
}

export async function updateFlowStatus(
  accountId: string,
  flowId: string,
  status: FlowStatus,
): Promise<FlowDto | null> {
  assertAccountId(accountId);
  return withTransaction(async (session) => {
    const updated = await FlowModel.findOneAndUpdate(
      { _id: flowId, accountId },
      { $set: { status } },
      { session, returnDocument: 'after', runValidators: true },
    ).lean();
    if (!updated) return null;

    if (status !== 'active') {
      await FlowRunModel.updateMany(
        { accountId, flowId, status: 'active' },
        {
          $set: {
            status: 'cancelled',
            endedAt: new Date(),
            endReason: `flow_${status}`,
          },
        },
        { session },
      );
    }

    return toFlowDto(updated);
  });
}

export async function listFlowRunsWithEvents(
  accountId: string,
  flowId: string,
  limit = 50,
) {
  assertAccountId(accountId);
  await connectDb();

  const runs = await FlowRunModel.find({ accountId, flowId })
    .sort({ startedAt: -1 })
    .limit(Math.min(Math.max(limit, 1), 100))
    .lean();

  const contactIds = [...new Set(runs.flatMap((r) => (r.contactId ? [r.contactId] : [])))];
  const runIds = runs.map((r) => r._id);

  const [contacts, events] = await Promise.all([
    contactIds.length
      ? ContactModel.find({ accountId, _id: { $in: contactIds } })
          .select('_id name phone')
          .lean()
      : Promise.resolve([]),
    runIds.length
      ? FlowRunEventModel.find({ accountId, flowRunId: { $in: runIds } })
          .sort({ createdAt: 1 })
          .lean()
      : Promise.resolve([]),
  ]);

  const contactMap = new Map(
    contacts.map((c) => [c._id, { id: c._id, name: c.name ?? null, phone: c.phone }]),
  );

  return {
    runs: runs.map((r) => ({
      id: r._id,
      status: r.status,
      current_node_key: r.currentNodeKey,
      started_at: r.startedAt.toISOString(),
      last_advanced_at: r.lastAdvancedAt.toISOString(),
      ended_at: r.endedAt ? r.endedAt.toISOString() : null,
      end_reason: r.endReason ?? null,
      vars: r.vars ?? {},
      reprompt_count: r.repromptCount,
      contact: r.contactId ? (contactMap.get(r.contactId) ?? null) : null,
    })),
    events: events.map((e) => ({
      flow_run_id: e.flowRunId,
      event_type: e.eventType,
      node_key: e.nodeKey ?? null,
      payload: e.payload ?? {},
      created_at: e.createdAt.toISOString(),
    })),
  };
}

/** Replaces public.increment_flow_execution_count RPC (migration 012). */
export async function incrementFlowExecutionCount(
  accountId: string,
  flowId: string,
): Promise<void> {
  assertAccountId(accountId);
  await connectDb();
  await FlowModel.updateOne(
    { _id: flowId, accountId },
    { $inc: { executionCount: 1 }, $set: { lastExecutedAt: new Date() } },
  );
}

// --- flow_runs & events ---
export async function createFlowRun(
  accountId: string,
  userId: string,
  input: {
    flowId: string;
    contactId?: string | null;
    conversationId?: string | null;
    currentNodeKey?: string | null;
    vars?: Record<string, unknown>;
  },
): Promise<Omit<IFlowRun, '_id'> & { id: string }> {
  assertAccountId(accountId);
  await connectDb();
  try {
    const doc = await FlowRunModel.create({
      _id: newUuid(),
      accountId,
      flowId: input.flowId,
      userId,
      contactId: input.contactId ?? null,
      conversationId: input.conversationId ?? null,
      currentNodeKey: input.currentNodeKey ?? null,
      vars: input.vars ?? {},
      status: 'active',
    });
    return doc.toObject() as unknown as Omit<IFlowRun, '_id'> & { id: string };
  } catch (err) {
    if (isMongoDuplicateKeyError(err)) {
      throw new AccountConflictError('Contact already has an active flow run');
    }
    throw err;
  }
}

export async function advanceFlowRunOptimistic(
  accountId: string,
  runId: string,
  expectedTransitionSeq: number,
  patch: Partial<{
    status: FlowRunStatus;
    currentNodeKey: string | null;
    vars: Record<string, unknown>;
    repromptCount: number;
    endedAt: Date | null;
    endReason: string | null;
  }>,
): Promise<IFlowRun | null> {
  assertAccountId(accountId);
  await connectDb();
  return FlowRunModel.findOneAndUpdate(
    { _id: runId, accountId, transitionSeq: expectedTransitionSeq },
    {
      $set: { ...patch, lastAdvancedAt: new Date() },
      $inc: { transitionSeq: 1 },
    },
    { returnDocument: 'after', runValidators: true },
  ).lean();
}

export async function appendFlowRunEvent(
  accountId: string,
  flowRunId: string,
  input: { eventType: FlowRunEventType; nodeKey?: string | null; payload?: Record<string, unknown> },
): Promise<IFlowRunEvent> {
  assertAccountId(accountId);
  await connectDb();
  const doc = await FlowRunEventModel.create({
    _id: newUuid(),
    accountId,
    flowRunId,
    eventType: input.eventType,
    nodeKey: input.nodeKey ?? null,
    payload: input.payload ?? {},
  });
  return doc.toObject() as unknown as IFlowRunEvent;
}

/**
 * Named exception to Invariant #3: cron worker sweeps timed-out active flow runs across accounts.
 * Exact parity with public.list_timed_out_flow_runs (migration 058):
 * default timeout 24h, clamped to (0, 87600] hours.
 */
export async function listTimedOutFlowRuns(
  now: Date = new Date(),
  limit = 100,
): Promise<Array<{ id: string; accountId: string; lastAdvancedAt: Date; fallbackPolicy: Record<string, unknown> }>> {
  await connectDb();
  const cappedLimit = Math.max(limit, 0);
  if (cappedLimit === 0) return [];

  const rows = await FlowRunModel.aggregate<{
    _id: string;
    accountId: string;
    lastAdvancedAt: Date;
    fallbackPolicy?: Record<string, unknown>;
  }>([
    { $match: { status: 'active' } },
    {
      $lookup: {
        from: 'flows',
        localField: 'flowId',
        foreignField: '_id',
        as: 'flow',
      },
    },
    { $unwind: { path: '$flow', preserveNullAndEmptyArrays: true } },
    {
      $addFields: {
        timeoutHours: {
          $let: {
            vars: { raw: '$flow.fallbackPolicy.on_timeout_hours' },
            in: {
              $cond: [
                { $and: [{ $isNumber: '$$raw' }, { $gt: ['$$raw', 0] }] },
                { $min: ['$$raw', 87600] },
                24,
              ],
            },
          },
        },
      },
    },
    {
      $addFields: {
        timeoutCutoff: {
          $subtract: [now, { $multiply: ['$timeoutHours', 3600000] }],
        },
      },
    },
    { $match: { $expr: { $lte: ['$lastAdvancedAt', '$timeoutCutoff'] } } },
    { $sort: { lastAdvancedAt: 1, _id: 1 } },
    { $limit: cappedLimit },
    {
      $project: {
        _id: 1,
        accountId: 1,
        lastAdvancedAt: 1,
        fallbackPolicy: '$flow.fallbackPolicy',
      },
    },
  ]);

  return rows.map((r) => ({
    id: r._id,
    accountId: r.accountId,
    lastAdvancedAt: r.lastAdvancedAt,
    fallbackPolicy: r.fallbackPolicy ?? {},
  }));
}

/** Pause active flow runs for a contact when a human agent replies. */
export async function pauseActiveFlowRunsForContact(
  accountId: string,
  contactId: string,
): Promise<number> {
  assertAccountId(accountId);
  await connectDb();
  const res = await FlowRunModel.updateMany(
    { accountId, contactId, status: 'active' },
    { $set: { status: 'paused_by_agent', endedAt: new Date(), endReason: 'agent_replied' } },
  );
  return res.modifiedCount;
}

/** Atomically mark an active flow run timed_out and append audit event. */
export async function markFlowRunTimedOut(
  accountId: string,
  runId: string,
  endReason: string,
  payload: Record<string, unknown>,
  now: Date = new Date(),
): Promise<boolean> {
  assertAccountId(accountId);
  await connectDb();
  const updated = await FlowRunModel.findOneAndUpdate(
    { _id: runId, accountId, status: 'active' },
    { $set: { status: 'timed_out', endedAt: now, endReason } },
    { returnDocument: 'after' },
  ).lean();
  if (!updated) return false;
  await appendFlowRunEvent(accountId, runId, { eventType: 'timeout', payload });
  return true;
}

export async function listActiveFlows(accountId: string): Promise<FlowDto[]> {
  assertAccountId(accountId);
  await connectDb();
  const rows = await FlowModel.find({ accountId, status: 'active' })
    .sort({ createdAt: 1 })
    .lean();
  return rows.map(toFlowDto);
}

export async function getActiveFlowRunForContact(
  accountId: string,
  contactId: string,
): Promise<IFlowRun | null> {
  assertAccountId(accountId);
  await connectDb();
  return FlowRunModel.findOne({ accountId, contactId, status: 'active' })
    .sort({ startedAt: -1 })
    .lean();
}

export async function hasFlowRunReplyEvent(
  accountId: string,
  contactId: string,
  metaMessageId: string,
): Promise<boolean> {
  assertAccountId(accountId);
  await connectDb();
  const runs = await FlowRunModel.find({ accountId, contactId })
    .select('_id')
    .lean();
  if (runs.length === 0) return false;
  const hit = await FlowRunEventModel.exists({
    accountId,
    flowRunId: { $in: runs.map((r) => r._id) },
    eventType: 'reply_received',
    'payload.meta_message_id': metaMessageId,
  });
  return Boolean(hit);
}

export async function setFlowRunLastPromptMessageId(
  accountId: string,
  runId: string,
  messageId: string | null,
): Promise<void> {
  assertAccountId(accountId);
  await connectDb();
  await FlowRunModel.updateOne(
    { _id: runId, accountId },
    { $set: { lastPromptMessageId: messageId } },
  );
}

export async function endFlowRun(
  accountId: string,
  runId: string,
  status: 'completed' | 'handed_off' | 'cancelled' | 'failed',
  endReason: string,
): Promise<void> {
  assertAccountId(accountId);
  await connectDb();
  await FlowRunModel.updateOne(
    { _id: runId, accountId, status: 'active' },
    { $set: { status, endedAt: new Date(), endReason } },
  );
}

export async function updateFlowRunCurrentNodeKey(
  accountId: string,
  runId: string,
  expectedOldKey: string | null,
  newKey: string,
): Promise<boolean> {
  assertAccountId(accountId);
  await connectDb();
  const updated = await FlowRunModel.findOneAndUpdate(
    {
      _id: runId,
      accountId,
      status: 'active',
      currentNodeKey: expectedOldKey,
    },
    { $set: { currentNodeKey: newKey, lastAdvancedAt: new Date() } },
    { returnDocument: 'after' },
  ).lean();
  return Boolean(updated);
}

export async function claimFlowRunFallbackTransition(
  accountId: string,
  runId: string,
  fromKey: string,
  expectedSeq: number,
  patch: {
    repromptCount: number;
    status?: 'handed_off' | 'completed';
    endedAt?: Date;
    endReason?: string;
  },
): Promise<boolean> {
  assertAccountId(accountId);
  await connectDb();
  const set: Record<string, unknown> = {
    repromptCount: patch.repromptCount,
    transitionSeq: expectedSeq + 1,
  };
  if (patch.status) set.status = patch.status;
  if (patch.endedAt) set.endedAt = patch.endedAt;
  if (patch.endReason) set.endReason = patch.endReason;
  const updated = await FlowRunModel.findOneAndUpdate(
    {
      _id: runId,
      accountId,
      status: 'active',
      currentNodeKey: fromKey,
      transitionSeq: expectedSeq,
    },
    { $set: set },
    { returnDocument: 'after' },
  ).lean();
  return Boolean(updated);
}
