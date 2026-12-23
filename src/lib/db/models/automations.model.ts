import mongoose, { Schema, type Model } from 'mongoose';
import { baseSchemaOptions, uuidIdField } from '../schema-helpers';

export const AUTOMATION_BRANCHES = ['yes', 'no'] as const;
export type AutomationBranch = (typeof AUTOMATION_BRANCHES)[number];

export const AUTOMATION_LOG_STATUSES = ['success', 'partial', 'failed'] as const;
export type AutomationLogStatus = (typeof AUTOMATION_LOG_STATUSES)[number];

export const AUTOMATION_PENDING_STATUSES = [
  'pending',
  'running',
  'done',
  'failed',
  'awaiting_reply',
  'expired',
  'superseded',
] as const;
export type AutomationPendingStatus = (typeof AUTOMATION_PENDING_STATUSES)[number];

// --- embedded automation_steps (stable string UUID _id preserved) ---
export interface IAutomationStep {
  _id: string;
  parentStepId: string | null;
  branch: AutomationBranch | null;
  stepType: string;
  stepConfig: Record<string, unknown>;
  position: number;
  createdAt: Date;
}

const AutomationStepSchema = new Schema<IAutomationStep>(
  {
    _id: uuidIdField(),
    parentStepId: { type: String, default: null },
    branch: { type: String, enum: [...AUTOMATION_BRANCHES, null], default: null },
    stepType: { type: String, required: true },
    stepConfig: { type: Schema.Types.Mixed, required: true, default: {} },
    position: { type: Number, required: true },
    createdAt: { type: Date, required: true, default: () => new Date() },
  },
  { _id: true, versionKey: false },
);

// --- automations ---
export interface IAutomation {
  _id: string;
  accountId: string;
  userId: string;
  name: string;
  description: string | null;
  triggerType: string;
  triggerConfig: Record<string, unknown>;
  isActive: boolean;
  executionCount: number;
  lastExecutedAt: Date | null;
  steps: IAutomationStep[];
  createdAt: Date;
  updatedAt: Date;
}

const AutomationSchema = new Schema<IAutomation>(
  {
    _id: uuidIdField(),
    accountId: { type: String, required: true },
    userId: { type: String, required: true },
    name: { type: String, required: true },
    description: { type: String, default: null },
    triggerType: { type: String, required: true },
    triggerConfig: { type: Schema.Types.Mixed, required: true, default: {} },
    isActive: { type: Boolean, required: true, default: false },
    executionCount: { type: Number, required: true, default: 0 },
    lastExecutedAt: { type: Date, default: null },
    steps: { type: [AutomationStepSchema], required: true, default: [] },
  },
  { ...baseSchemaOptions(true), collection: 'automations' },
);
AutomationSchema.index({ userId: 1 }, { name: 'idx_automations_user_id' });
AutomationSchema.index({ accountId: 1 }, { name: 'idx_automations_account' });
AutomationSchema.index(
  { triggerType: 1 },
  {
    name: 'idx_automations_active_trigger',
    partialFilterExpression: { isActive: true },
  },
);
AutomationSchema.index(
  { accountId: 1, triggerType: 1 },
  {
    name: 'idx_automations_account_active_trigger',
    partialFilterExpression: { isActive: true },
  },
);

// --- automation_logs ---
export interface IAutomationLog {
  _id: string;
  accountId: string;
  automationId: string;
  userId: string;
  contactId: string | null;
  triggerEvent: string;
  stepsExecuted: unknown[];
  status: AutomationLogStatus;
  errorMessage: string | null;
  createdAt: Date;
}

const AutomationLogSchema = new Schema<IAutomationLog>(
  {
    _id: uuidIdField(),
    accountId: { type: String, required: true },
    automationId: { type: String, required: true },
    userId: { type: String, required: true },
    contactId: { type: String, default: null },
    triggerEvent: { type: String, required: true },
    stepsExecuted: { type: [Schema.Types.Mixed], required: true, default: [] },
    status: { type: String, required: true, enum: AUTOMATION_LOG_STATUSES },
    errorMessage: { type: String, default: null },
  },
  {
    ...baseSchemaOptions({ createdAt: 'createdAt', updatedAt: false }),
    collection: 'automation_logs',
  },
);
AutomationLogSchema.index(
  { automationId: 1, createdAt: -1 },
  { name: 'idx_automation_logs_automation' },
);
AutomationLogSchema.index({ userId: 1 }, { name: 'idx_automation_logs_user' });
AutomationLogSchema.index({ accountId: 1 }, { name: 'idx_automation_logs_account' });

// --- automation_pending_executions ---
export interface IAutomationPendingExecution {
  _id: string;
  accountId: string;
  automationId: string;
  userId: string;
  contactId: string | null;
  logId: string | null;
  parentStepId: string | null;
  branch: AutomationBranch | null;
  nextStepPosition: number;
  context: Record<string, unknown>;
  status: AutomationPendingStatus;
  runAt: Date;
  claimedAt: Date | null;
  parkedStepId: string | null;
  createdAt: Date;
}

const AutomationPendingExecutionSchema = new Schema<IAutomationPendingExecution>(
  {
    _id: uuidIdField(),
    accountId: { type: String, required: true },
    automationId: { type: String, required: true },
    userId: { type: String, required: true },
    contactId: { type: String, default: null },
    logId: { type: String, default: null },
    parentStepId: { type: String, default: null },
    branch: { type: String, enum: [...AUTOMATION_BRANCHES, null], default: null },
    nextStepPosition: { type: Number, required: true },
    context: { type: Schema.Types.Mixed, required: true, default: {} },
    status: { type: String, required: true, enum: AUTOMATION_PENDING_STATUSES, default: 'pending' },
    runAt: { type: Date, required: true },
    claimedAt: { type: Date, default: null },
    parkedStepId: { type: String, default: null },
  },
  {
    ...baseSchemaOptions({ createdAt: 'createdAt', updatedAt: false }),
    collection: 'automation_pending_executions',
  },
);
AutomationPendingExecutionSchema.index({ accountId: 1 }, { name: 'idx_automation_pending_account' });
AutomationPendingExecutionSchema.index(
  { runAt: 1 },
  {
    name: 'idx_automation_pending_due',
    partialFilterExpression: { status: 'pending' },
  },
);
AutomationPendingExecutionSchema.index(
  { accountId: 1, contactId: 1 },
  {
    name: 'idx_automation_pending_awaiting_reply',
    partialFilterExpression: { status: 'awaiting_reply' },
  },
);
AutomationPendingExecutionSchema.index(
  { claimedAt: 1 },
  {
    name: 'idx_automation_pending_stalled',
    partialFilterExpression: { status: 'running' },
  },
);
AutomationPendingExecutionSchema.index(
  { automationId: 1, contactId: 1, parkedStepId: 1 },
  {
    unique: true,
    name: 'uq_automation_pending_wait_per_contact_step',
    partialFilterExpression: {
      status: 'pending',
      contactId: { $type: 'string' },
      parkedStepId: { $type: 'string' },
    },
  },
);

export const AutomationModel: Model<IAutomation> =
  (mongoose.models.Automation as Model<IAutomation>) ||
  mongoose.model<IAutomation>('Automation', AutomationSchema);

export const AutomationLogModel: Model<IAutomationLog> =
  (mongoose.models.AutomationLog as Model<IAutomationLog>) ||
  mongoose.model<IAutomationLog>('AutomationLog', AutomationLogSchema);

export const AutomationPendingExecutionModel: Model<IAutomationPendingExecution> =
  (mongoose.models.AutomationPendingExecution as Model<IAutomationPendingExecution>) ||
  mongoose.model<IAutomationPendingExecution>(
    'AutomationPendingExecution',
    AutomationPendingExecutionSchema,
  );
