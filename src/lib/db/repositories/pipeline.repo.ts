import { connectDb } from '../mongoose';
import { newUuid } from '../schema-helpers';
import { withTransaction } from '../transaction';
import {
  ContactModel,
  ConversationModel,
  DealModel,
  PipelineModel,
  PipelineStageModel,
  type DealStatus,
  type IDeal,
  type IPipeline,
  type IPipelineStage,
} from '../models';
import { AccountValidationError } from './account-errors';
import { assertAccountId, deletePipelineWithIntegrity } from './integrity';

export interface PipelineDto {
  id: string;
  account_id: string;
  user_id: string;
  name: string;
  created_at: string;
}

export interface PipelineStageDto {
  id: string;
  account_id: string;
  pipeline_id: string;
  name: string;
  position: number;
  color: string;
  created_at: string;
}

export interface DealDto {
  id: string;
  account_id: string;
  user_id: string;
  pipeline_id: string;
  stage_id: string;
  contact_id: string | null;
  conversation_id: string | null;
  assigned_to: string | null;
  title: string;
  value: number;
  currency: string;
  notes: string | null;
  expected_close_date: string | null;
  status: DealStatus;
  closed_at: string | null;
  created_at: string;
  updated_at: string;
}

export function toPipelineDto(doc: IPipeline): PipelineDto {
  return {
    id: doc._id,
    account_id: doc.accountId,
    user_id: doc.userId,
    name: doc.name,
    created_at: doc.createdAt.toISOString(),
  };
}

export function toPipelineStageDto(doc: IPipelineStage): PipelineStageDto {
  return {
    id: doc._id,
    account_id: doc.accountId,
    pipeline_id: doc.pipelineId,
    name: doc.name,
    position: doc.position,
    color: doc.color,
    created_at: doc.createdAt.toISOString(),
  };
}

export function toDealDto(doc: IDeal): DealDto {
  return {
    id: doc._id,
    account_id: doc.accountId,
    user_id: doc.userId,
    pipeline_id: doc.pipelineId,
    stage_id: doc.stageId,
    contact_id: doc.contactId ?? null,
    conversation_id: doc.conversationId ?? null,
    assigned_to: doc.assignedTo ?? null,
    title: doc.title,
    value: doc.value,
    currency: doc.currency,
    notes: doc.notes ?? null,
    expected_close_date: doc.expectedCloseDate ? doc.expectedCloseDate.toISOString() : null,
    status: doc.status,
    closed_at: doc.closedAt ? doc.closedAt.toISOString() : null,
    created_at: doc.createdAt.toISOString(),
    updated_at: doc.updatedAt.toISOString(),
  };
}

function closedAtForStatus(
  status: DealStatus,
  previousStatus?: DealStatus,
  previousClosedAt?: Date | null,
): Date | null {
  if (status === 'open') return null;
  if (previousStatus === status && previousClosedAt) return previousClosedAt;
  return new Date();
}

/** Replaces enforce_deal_pipeline_account trigger (migration 068). */
async function assertDealRefsInAccount(
  accountId: string,
  refs: {
    pipelineId: string;
    stageId: string;
    contactId?: string | null;
    conversationId?: string | null;
  },
): Promise<void> {
  const [pipeline, stage, contactOk, convOk] = await Promise.all([
    PipelineModel.exists({ _id: refs.pipelineId, accountId }),
    PipelineStageModel.findOne({ _id: refs.stageId, accountId })
      .select('pipelineId')
      .lean(),
    refs.contactId ? ContactModel.exists({ _id: refs.contactId, accountId }) : Promise.resolve(true),
    refs.conversationId
      ? ConversationModel.exists({ _id: refs.conversationId, accountId })
      : Promise.resolve(true),
  ]);

  if (!pipeline) {
    throw new AccountValidationError('Pipeline does not belong to this account');
  }
  if (!stage || stage.pipelineId !== refs.pipelineId) {
    throw new AccountValidationError('Stage does not belong to this pipeline/account');
  }
  if (!contactOk) {
    throw new AccountValidationError('Contact does not belong to this account');
  }
  if (!convOk) {
    throw new AccountValidationError('Conversation does not belong to this account');
  }
}

// --- pipelines ---
export async function listPipelines(
  accountId: string,
): Promise<Array<PipelineDto & { stages: PipelineStageDto[] }>> {
  assertAccountId(accountId);
  await connectDb();
  const [pipelines, stages] = await Promise.all([
    PipelineModel.find({ accountId }).sort({ createdAt: 1 }).lean(),
    PipelineStageModel.find({ accountId }).sort({ position: 1 }).lean(),
  ]);

  const byPipeline = new Map<string, PipelineStageDto[]>();
  for (const s of stages) {
    const arr = byPipeline.get(s.pipelineId) ?? [];
    arr.push(toPipelineStageDto(s));
    byPipeline.set(s.pipelineId, arr);
  }

  return pipelines.map((p) => ({
    ...toPipelineDto(p),
    stages: byPipeline.get(p._id) ?? [],
  }));
}

export async function createPipeline(
  accountId: string,
  userId: string,
  name: string,
  initialStages?: Array<{ name: string; color?: string }>,
): Promise<PipelineDto & { stages: PipelineStageDto[] }> {
  assertAccountId(accountId);
  return withTransaction(async (session) => {
    const [pipeline] = await PipelineModel.create(
      [{ _id: newUuid(), accountId, userId, name }],
      { session },
    );

    const stageDocs =
      initialStages && initialStages.length > 0
        ? await PipelineStageModel.insertMany(
            initialStages.map((s, idx) => ({
              _id: newUuid(),
              accountId,
              pipelineId: pipeline._id,
              name: s.name,
              position: idx,
              color: s.color ?? '#3b82f6',
            })),
            { session },
          )
        : [];

    return {
      ...toPipelineDto(pipeline),
      stages: stageDocs.map(toPipelineStageDto),
    };
  });
}

export async function updatePipeline(
  accountId: string,
  pipelineId: string,
  name: string,
): Promise<PipelineDto | null> {
  assertAccountId(accountId);
  await connectDb();
  const updated = await PipelineModel.findOneAndUpdate(
    { _id: pipelineId, accountId },
    { $set: { name } },
    { returnDocument: 'after', runValidators: true },
  ).lean();
  return updated ? toPipelineDto(updated) : null;
}

export async function deletePipeline(accountId: string, pipelineId: string): Promise<boolean> {
  assertAccountId(accountId);
  await connectDb();
  return deletePipelineWithIntegrity(accountId, pipelineId);
}

// --- pipeline_stages ---
export async function listPipelineStages(
  accountId: string,
  pipelineId: string,
): Promise<PipelineStageDto[]> {
  assertAccountId(accountId);
  await connectDb();
  const rows = await PipelineStageModel.find({ accountId, pipelineId })
    .sort({ position: 1 })
    .lean();
  return rows.map(toPipelineStageDto);
}

export async function createPipelineStage(
  accountId: string,
  pipelineId: string,
  input: { name: string; color?: string; position?: number },
): Promise<PipelineStageDto> {
  assertAccountId(accountId);
  await connectDb();
  const exists = await PipelineModel.exists({ _id: pipelineId, accountId });
  if (!exists) throw new AccountValidationError('Pipeline not found');

  let position = input.position;
  if (position === undefined) {
    const last = await PipelineStageModel.findOne({ accountId, pipelineId })
      .sort({ position: -1 })
      .select('position')
      .lean();
    position = last ? last.position + 1 : 0;
  }

  const doc = await PipelineStageModel.create({
    _id: newUuid(),
    accountId,
    pipelineId,
    name: input.name,
    color: input.color ?? '#3b82f6',
    position,
  });
  return toPipelineStageDto(doc);
}

export async function updatePipelineStage(
  accountId: string,
  pipelineId: string,
  stageId: string,
  patch: { name?: string; color?: string; position?: number },
): Promise<PipelineStageDto | null> {
  assertAccountId(accountId);
  await connectDb();
  const set: Record<string, unknown> = {};
  if (patch.name !== undefined) set.name = patch.name;
  if (patch.color !== undefined) set.color = patch.color;
  if (patch.position !== undefined) set.position = patch.position;

  const updated = await PipelineStageModel.findOneAndUpdate(
    { _id: stageId, accountId, pipelineId },
    { $set: set },
    { returnDocument: 'after', runValidators: true },
  ).lean();
  return updated ? toPipelineStageDto(updated) : null;
}

export async function reorderPipelineStages(
  accountId: string,
  pipelineId: string,
  orderedStageIds: string[],
): Promise<PipelineStageDto[]> {
  assertAccountId(accountId);
  return withTransaction(async (session) => {
    const count = await PipelineStageModel.countDocuments({
      accountId,
      pipelineId,
      _id: { $in: orderedStageIds },
    }).session(session);
    if (count !== orderedStageIds.length) {
      throw new AccountValidationError('One or more stages do not belong to this pipeline');
    }

    for (let i = 0; i < orderedStageIds.length; i++) {
      await PipelineStageModel.updateOne(
        { _id: orderedStageIds[i], accountId, pipelineId },
        { $set: { position: i } },
        { session },
      );
    }

    const rows = await PipelineStageModel.find({ accountId, pipelineId })
      .sort({ position: 1 })
      .session(session)
      .lean();
    return rows.map(toPipelineStageDto);
  });
}

export async function deletePipelineStage(
  accountId: string,
  pipelineId: string,
  stageId: string,
): Promise<boolean> {
  assertAccountId(accountId);
  await connectDb();
  const hasDeals = await DealModel.exists({ accountId, pipelineId, stageId });
  if (hasDeals) {
    throw new AccountValidationError('Cannot delete a stage that still contains deals');
  }
  const res = await PipelineStageModel.deleteOne({ _id: stageId, accountId, pipelineId });
  return res.deletedCount === 1;
}

// --- deals ---
export async function listDeals(
  accountId: string,
  filter: { pipelineId?: string; stageId?: string; contactId?: string; status?: DealStatus } = {},
): Promise<DealDto[]> {
  assertAccountId(accountId);
  await connectDb();
  const query: Record<string, unknown> = { accountId };
  if (filter.pipelineId) query.pipelineId = filter.pipelineId;
  if (filter.stageId) query.stageId = filter.stageId;
  if (filter.contactId) query.contactId = filter.contactId;
  if (filter.status) query.status = filter.status;
  const rows = await DealModel.find(query).sort({ createdAt: -1 }).lean();
  return rows.map(toDealDto);
}

export async function getDealById(accountId: string, dealId: string): Promise<DealDto | null> {
  assertAccountId(accountId);
  await connectDb();
  const doc = await DealModel.findOne({ _id: dealId, accountId }).lean();
  return doc ? toDealDto(doc) : null;
}

export async function createDeal(
  accountId: string,
  userId: string,
  input: {
    pipelineId: string;
    stageId: string;
    contactId?: string | null;
    conversationId?: string | null;
    assignedTo?: string | null;
    title: string;
    value?: number;
    currency?: string;
    notes?: string | null;
    expectedCloseDate?: Date | null;
    status?: DealStatus;
  },
): Promise<DealDto> {
  assertAccountId(accountId);
  await connectDb();

  await assertDealRefsInAccount(accountId, {
    pipelineId: input.pipelineId,
    stageId: input.stageId,
    contactId: input.contactId,
    conversationId: input.conversationId,
  });

  const status: DealStatus = input.status ?? 'open';
  const doc = await DealModel.create({
    _id: newUuid(),
    accountId,
    userId,
    pipelineId: input.pipelineId,
    stageId: input.stageId,
    contactId: input.contactId ?? null,
    conversationId: input.conversationId ?? null,
    assignedTo: input.assignedTo ?? null,
    title: input.title,
    value: input.value ?? 0,
    currency: input.currency ?? 'USD',
    notes: input.notes ?? null,
    expectedCloseDate: input.expectedCloseDate ?? null,
    status,
    closedAt: closedAtForStatus(status),
  });
  return toDealDto(doc);
}

export async function updateDeal(
  accountId: string,
  dealId: string,
  patch: {
    pipelineId?: string;
    stageId?: string;
    contactId?: string | null;
    conversationId?: string | null;
    assignedTo?: string | null;
    title?: string;
    value?: number;
    currency?: string;
    notes?: string | null;
    expectedCloseDate?: Date | null;
    status?: DealStatus;
  },
): Promise<DealDto | null> {
  assertAccountId(accountId);
  await connectDb();

  const existing = await DealModel.findOne({ _id: dealId, accountId }).lean();
  if (!existing) return null;

  const nextPipelineId = patch.pipelineId ?? existing.pipelineId;
  const nextStageId = patch.stageId ?? existing.stageId;
  const nextContactId = patch.contactId !== undefined ? patch.contactId : existing.contactId;
  const nextConvId =
    patch.conversationId !== undefined ? patch.conversationId : existing.conversationId;

  if (
    patch.pipelineId !== undefined ||
    patch.stageId !== undefined ||
    patch.contactId !== undefined ||
    patch.conversationId !== undefined
  ) {
    await assertDealRefsInAccount(accountId, {
      pipelineId: nextPipelineId,
      stageId: nextStageId,
      contactId: nextContactId,
      conversationId: nextConvId,
    });
  }

  const set: Record<string, unknown> = {};
  if (patch.pipelineId !== undefined) set.pipelineId = patch.pipelineId;
  if (patch.stageId !== undefined) set.stageId = patch.stageId;
  if (patch.contactId !== undefined) set.contactId = patch.contactId;
  if (patch.conversationId !== undefined) set.conversationId = patch.conversationId;
  if (patch.assignedTo !== undefined) set.assignedTo = patch.assignedTo;
  if (patch.title !== undefined) set.title = patch.title;
  if (patch.value !== undefined) set.value = patch.value;
  if (patch.currency !== undefined) set.currency = patch.currency;
  if (patch.notes !== undefined) set.notes = patch.notes;
  if (patch.expectedCloseDate !== undefined) set.expectedCloseDate = patch.expectedCloseDate;
  if (patch.status !== undefined) {
    set.status = patch.status;
    set.closedAt = closedAtForStatus(patch.status, existing.status, existing.closedAt);
  }

  const updated = await DealModel.findOneAndUpdate(
    { _id: dealId, accountId },
    { $set: set },
    { returnDocument: 'after', runValidators: true },
  ).lean();
  return updated ? toDealDto(updated) : null;
}

export async function deleteDeal(accountId: string, dealId: string): Promise<boolean> {
  assertAccountId(accountId);
  await connectDb();
  const res = await DealModel.deleteOne({ _id: dealId, accountId });
  return res.deletedCount === 1;
}
