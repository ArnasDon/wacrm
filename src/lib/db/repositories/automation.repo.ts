import { connectDb } from '../mongoose';
import { isMongoDuplicateKeyError, newUuid } from '../schema-helpers';
import {
  AutomationLogModel,
  AutomationModel,
  AutomationPendingExecutionModel,
  type AutomationBranch,
  type AutomationLogStatus,
  type AutomationPendingStatus,
  type IAutomation,
  type IAutomationLog,
  type IAutomationPendingExecution,
  type IAutomationStep,
} from '../models';
import { AccountConflictError } from './account-errors';
import { assertAccountId, deleteAutomationWithIntegrity } from './integrity';

export interface AutomationStepInput {
  id?: string; // Keep existing step ID stable when provided!
  parentStepId?: string | null;
  branch?: AutomationBranch | null;
  stepType: string;
  stepConfig?: Record<string, unknown>;
  position: number;
}

export interface AutomationDto {
  id: string;
  account_id: string;
  user_id: string;
  name: string;
  description: string | null;
  trigger_type: string;
  trigger_config: Record<string, unknown>;
  is_active: boolean;
  execution_count: number;
  last_executed_at: string | null;
  steps: Array<{
    id: string;
    parent_step_id: string | null;
    branch: AutomationBranch | null;
    step_type: string;
    step_config: Record<string, unknown>;
    position: number;
    created_at: string;
  }>;
  created_at: string;
  updated_at: string;
}

export function toAutomationDto(doc: IAutomation): AutomationDto {
  return {
    id: doc._id,
    account_id: doc.accountId,
    user_id: doc.userId,
    name: doc.name,
    description: doc.description ?? null,
    trigger_type: doc.triggerType,
    trigger_config: doc.triggerConfig ?? {},
    is_active: doc.isActive,
    execution_count: doc.executionCount,
    last_executed_at: doc.lastExecutedAt ? doc.lastExecutedAt.toISOString() : null,
    steps: (doc.steps ?? []).map((s: IAutomationStep) => ({
      id: s._id,
      parent_step_id: s.parentStepId ?? null,
      branch: s.branch ?? null,
      step_type: s.stepType,
      step_config: s.stepConfig ?? {},
      position: s.position,
      created_at: s.createdAt.toISOString(),
    })),
    created_at: doc.createdAt.toISOString(),
    updated_at: doc.updatedAt.toISOString(),
  };
}

function normalizeSteps(steps: AutomationStepInput[]): IAutomationStep[] {
  const now = new Date();
  return steps.map((s) => ({
    _id: s.id && s.id.trim() ? s.id : newUuid(),
    parentStepId: s.parentStepId ?? null,
    branch: s.branch ?? null,
    stepType: s.stepType,
    stepConfig: s.stepConfig ?? {},
    position: s.position,
    createdAt: now,
  }));
}

export async function listAutomations(accountId: string): Promise<AutomationDto[]> {
  assertAccountId(accountId);
  await connectDb();
  const rows = await AutomationModel.find({ accountId }).sort({ createdAt: -1 }).lean();
  return rows.map(toAutomationDto);
}

export async function listActiveAutomationsForTrigger(
  accountId: string,
  triggerType: string,
): Promise<AutomationDto[]> {
  assertAccountId(accountId);
  await connectDb();
  const rows = await AutomationModel.find({ accountId, triggerType, isActive: true }).lean();
  return rows.map(toAutomationDto);
}

export async function getAutomationById(
  accountId: string,
  automationId: string,
): Promise<AutomationDto | null> {
  assertAccountId(accountId);
  await connectDb();
  const doc = await AutomationModel.findOne({ _id: automationId, accountId }).lean();
  return doc ? toAutomationDto(doc) : null;
}

export async function createAutomation(
  accountId: string,
  userId: string,
  input: {
    name: string;
    description?: string | null;
    triggerType: string;
    triggerConfig?: Record<string, unknown>;
    isActive?: boolean;
    steps?: AutomationStepInput[];
  },
): Promise<AutomationDto> {
  assertAccountId(accountId);
  await connectDb();
  const doc = await AutomationModel.create({
    _id: newUuid(),
    accountId,
    userId,
    name: input.name,
    description: input.description ?? null,
    triggerType: input.triggerType,
    triggerConfig: input.triggerConfig ?? {},
    isActive: input.isActive ?? false,
    steps: input.steps ? normalizeSteps(input.steps) : [],
  });
  return toAutomationDto(doc);
}

export async function updateAutomation(
  accountId: string,
  automationId: string,
  patch: Partial<{
    name: string;
    description: string | null;
    triggerType: string;
    triggerConfig: Record<string, unknown>;
    isActive: boolean;
    steps: AutomationStepInput[];
  }>,
): Promise<AutomationDto | null> {
  assertAccountId(accountId);
  await connectDb();
  const set: Record<string, unknown> = {};
  if (patch.name !== undefined) set.name = patch.name;
  if (patch.description !== undefined) set.description = patch.description;
  if (patch.triggerType !== undefined) set.triggerType = patch.triggerType;
  if (patch.triggerConfig !== undefined) set.triggerConfig = patch.triggerConfig;
  if (patch.isActive !== undefined) set.isActive = patch.isActive;
  if (patch.steps !== undefined) set.steps = normalizeSteps(patch.steps);

  const updated = await AutomationModel.findOneAndUpdate(
    { _id: automationId, accountId },
    { $set: set },
    { returnDocument: 'after', runValidators: true },
  ).lean();
  return updated ? toAutomationDto(updated) : null;
}

export async function deleteAutomation(accountId: string, automationId: string): Promise<boolean> {
  assertAccountId(accountId);
  await connectDb();
  return deleteAutomationWithIntegrity(accountId, automationId);
}

/** Replaces public.increment_automation_execution_count RPC (migration 007). */
export async function incrementAutomationExecutionCount(
  accountId: string,
  automationId: string,
): Promise<void> {
  assertAccountId(accountId);
  await connectDb();
  await AutomationModel.updateOne(
    { _id: automationId, accountId },
    { $inc: { executionCount: 1 }, $set: { lastExecutedAt: new Date() } },
  );
}

// --- automation_logs ---
export async function createAutomationLog(
  accountId: string,
  userId: string,
  input: {
    automationId: string;
    contactId?: string | null;
    triggerEvent: string;
    stepsExecuted?: unknown[];
    status: AutomationLogStatus;
    errorMessage?: string | null;
  },
): Promise<IAutomationLog> {
  assertAccountId(accountId);
  await connectDb();
  const doc = await AutomationLogModel.create({
    _id: newUuid(),
    accountId,
    automationId: input.automationId,
    userId,
    contactId: input.contactId ?? null,
    triggerEvent: input.triggerEvent,
    stepsExecuted: input.stepsExecuted ?? [],
    status: input.status,
    errorMessage: input.errorMessage ?? null,
  });
  return doc.toObject() as unknown as IAutomationLog;
}

export async function listAutomationLogs(
  accountId: string,
  automationId: string,
  limit = 100,
): Promise<IAutomationLog[]> {
  assertAccountId(accountId);
  await connectDb();
  return AutomationLogModel.find({ accountId, automationId })
    .sort({ createdAt: -1 })
    .limit(Math.min(Math.max(limit, 1), 500))
    .lean();
}

// --- automation_pending_executions ---
export async function parkPendingAutomationExecution(
  accountId: string,
  userId: string,
  input: {
    automationId: string;
    contactId?: string | null;
    logId?: string | null;
    parentStepId?: string | null;
    branch?: AutomationBranch | null;
    nextStepPosition: number;
    context?: Record<string, unknown>;
    status?: AutomationPendingStatus;
    runAt: Date;
    parkedStepId?: string | null;
  },
): Promise<IAutomationPendingExecution> {
  assertAccountId(accountId);
  await connectDb();
  try {
    const doc = await AutomationPendingExecutionModel.create({
      _id: newUuid(),
      accountId,
      automationId: input.automationId,
      userId,
      contactId: input.contactId ?? null,
      logId: input.logId ?? null,
      parentStepId: input.parentStepId ?? null,
      branch: input.branch ?? null,
      nextStepPosition: input.nextStepPosition,
      context: input.context ?? {},
      status: input.status ?? 'pending',
      runAt: input.runAt,
      parkedStepId: input.parkedStepId ?? null,
    });
    return doc.toObject() as unknown as IAutomationPendingExecution;
  } catch (err) {
    if (isMongoDuplicateKeyError(err)) {
      throw new AccountConflictError('A pending wait already exists for this contact and step');
    }
    throw err;
  }
}

/**
 * Named exception to Invariant #3: cron worker sweeps due pending executions across accounts.
 * Atomically claims one execution by transitioning `status: 'pending' -> 'running'`.
 */
export async function claimNextDuePendingExecution(
  now: Date = new Date(),
): Promise<IAutomationPendingExecution | null> {
  await connectDb();
  return AutomationPendingExecutionModel.findOneAndUpdate(
    { status: 'pending', runAt: { $lte: now } },
    { $set: { status: 'running', claimedAt: now } },
    { sort: { runAt: 1 }, returnDocument: 'after' },
  ).lean();
}
