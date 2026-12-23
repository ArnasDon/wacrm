import mongoose, { Schema, type Model } from 'mongoose';
import { baseSchemaOptions, uuidIdField } from '../schema-helpers';

export const DEAL_STATUSES = ['open', 'won', 'lost'] as const;
export type DealStatus = (typeof DEAL_STATUSES)[number];

// --- pipelines ---
export interface IPipeline {
  _id: string;
  accountId: string;
  userId: string;
  name: string;
  createdAt: Date;
}

const PipelineSchema = new Schema<IPipeline>(
  {
    _id: uuidIdField(),
    accountId: { type: String, required: true },
    userId: { type: String, required: true },
    name: { type: String, required: true },
  },
  { ...baseSchemaOptions({ createdAt: 'createdAt', updatedAt: false }), collection: 'pipelines' },
);
PipelineSchema.index({ accountId: 1 }, { name: 'idx_pipelines_account' });

// --- pipeline_stages ---
export interface IPipelineStage {
  _id: string;
  accountId: string;
  pipelineId: string;
  name: string;
  position: number;
  color: string;
  createdAt: Date;
}

const PipelineStageSchema = new Schema<IPipelineStage>(
  {
    _id: uuidIdField(),
    accountId: { type: String, required: true },
    pipelineId: { type: String, required: true },
    name: { type: String, required: true },
    position: { type: Number, required: true, default: 0 },
    color: { type: String, required: true, default: '#3b82f6' },
  },
  {
    ...baseSchemaOptions({ createdAt: 'createdAt', updatedAt: false }),
    collection: 'pipeline_stages',
  },
);
PipelineStageSchema.index({ pipelineId: 1, position: 1 }, { name: 'idx_pipeline_stages_pipeline' });
PipelineStageSchema.index({ accountId: 1 }, { name: 'idx_pipeline_stages_account' });

// --- deals ---
export interface IDeal {
  _id: string;
  accountId: string;
  userId: string;
  pipelineId: string;
  stageId: string;
  contactId: string | null;
  conversationId: string | null;
  assignedTo: string | null;
  title: string;
  value: number;
  currency: string;
  notes: string | null;
  expectedCloseDate: Date | null;
  status: DealStatus;
  closedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const DealSchema = new Schema<IDeal>(
  {
    _id: uuidIdField(),
    accountId: { type: String, required: true },
    userId: { type: String, required: true },
    pipelineId: { type: String, required: true },
    stageId: { type: String, required: true },
    contactId: { type: String, default: null },
    conversationId: { type: String, default: null },
    assignedTo: { type: String, default: null },
    title: { type: String, required: true },
    value: { type: Number, required: true, default: 0 },
    currency: { type: String, default: 'USD' },
    notes: { type: String, default: null },
    expectedCloseDate: { type: Date, default: null },
    status: { type: String, required: true, enum: DEAL_STATUSES, default: 'open' },
    closedAt: { type: Date, default: null },
  },
  { ...baseSchemaOptions(true), collection: 'deals' },
);
DealSchema.index({ accountId: 1 }, { name: 'idx_deals_account' });
DealSchema.index({ pipelineId: 1 }, { name: 'idx_deals_pipeline' });
DealSchema.index({ stageId: 1 }, { name: 'idx_deals_stage' });
DealSchema.index({ assignedTo: 1 }, { name: 'idx_deals_assigned_to' });
DealSchema.index(
  { accountId: 1, closedAt: 1 },
  {
    name: 'idx_deals_account_closed',
    partialFilterExpression: { closedAt: { $type: 'date' } },
  },
);

export const PipelineModel: Model<IPipeline> =
  (mongoose.models.Pipeline as Model<IPipeline>) ||
  mongoose.model<IPipeline>('Pipeline', PipelineSchema);

export const PipelineStageModel: Model<IPipelineStage> =
  (mongoose.models.PipelineStage as Model<IPipelineStage>) ||
  mongoose.model<IPipelineStage>('PipelineStage', PipelineStageSchema);

export const DealModel: Model<IDeal> =
  (mongoose.models.Deal as Model<IDeal>) || mongoose.model<IDeal>('Deal', DealSchema);
