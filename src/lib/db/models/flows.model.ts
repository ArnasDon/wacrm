import mongoose, { Schema, type Model } from 'mongoose';
import { baseSchemaOptions, uuidIdField } from '../schema-helpers';

export const FLOW_STATUSES = ['draft', 'active', 'archived'] as const;
export type FlowStatus = (typeof FLOW_STATUSES)[number];

export const FLOW_TRIGGER_TYPES = ['keyword', 'first_inbound_message', 'manual'] as const;
export type FlowTriggerType = (typeof FLOW_TRIGGER_TYPES)[number];

export const FLOW_NODE_TYPES = [
  'start',
  'send_buttons',
  'send_list',
  'send_message',
  'send_media',
  'collect_input',
  'condition',
  'set_tag',
  'handoff',
  'http_fetch',
  'end',
] as const;
export type FlowNodeType = (typeof FLOW_NODE_TYPES)[number];

export const FLOW_RUN_STATUSES = [
  'active',
  'completed',
  'handed_off',
  'timed_out',
  'paused_by_agent',
  'cancelled',
  'failed',
] as const;
export type FlowRunStatus = (typeof FLOW_RUN_STATUSES)[number];

export const FLOW_RUN_EVENT_TYPES = [
  'started',
  'node_entered',
  'message_sent',
  'reply_received',
  'fallback_fired',
  'handoff',
  'timeout',
  'error',
  'completed',
] as const;
export type FlowRunEventType = (typeof FLOW_RUN_EVENT_TYPES)[number];

// --- embedded flow_nodes (stable string UUID _id and unique nodeKey per flow) ---
export interface IFlowNode {
  _id: string;
  nodeKey: string;
  nodeType: FlowNodeType;
  config: Record<string, unknown>;
  positionX: number;
  positionY: number;
  createdAt: Date;
}

const FlowNodeSchema = new Schema<IFlowNode>(
  {
    _id: uuidIdField(),
    nodeKey: { type: String, required: true },
    nodeType: { type: String, required: true, enum: FLOW_NODE_TYPES },
    config: { type: Schema.Types.Mixed, required: true, default: {} },
    positionX: { type: Number, required: true, default: 0 },
    positionY: { type: Number, required: true, default: 0 },
    createdAt: { type: Date, required: true, default: () => new Date() },
  },
  { _id: true, versionKey: false },
);

// --- flows ---
export interface IFlow {
  _id: string;
  accountId: string;
  userId: string;
  name: string;
  description: string | null;
  status: FlowStatus;
  triggerType: FlowTriggerType;
  triggerConfig: Record<string, unknown>;
  entryNodeId: string | null;
  fallbackPolicy: Record<string, unknown>;
  executionCount: number;
  lastExecutedAt: Date | null;
  nodes: IFlowNode[];
  createdAt: Date;
  updatedAt: Date;
}

const DEFAULT_FALLBACK_POLICY = {
  on_unknown_reply: 'reprompt',
  max_reprompts: 2,
  on_timeout_hours: 24,
  on_exhaust: 'handoff',
};

const FlowSchema = new Schema<IFlow>(
  {
    _id: uuidIdField(),
    accountId: { type: String, required: true },
    userId: { type: String, required: true },
    name: { type: String, required: true },
    description: { type: String, default: null },
    status: { type: String, required: true, enum: FLOW_STATUSES, default: 'draft' },
    triggerType: { type: String, required: true, enum: FLOW_TRIGGER_TYPES },
    triggerConfig: { type: Schema.Types.Mixed, required: true, default: {} },
    entryNodeId: { type: String, default: null },
    fallbackPolicy: {
      type: Schema.Types.Mixed,
      required: true,
      default: () => ({ ...DEFAULT_FALLBACK_POLICY }),
    },
    executionCount: { type: Number, required: true, default: 0 },
    lastExecutedAt: { type: Date, default: null },
    nodes: {
      type: [FlowNodeSchema],
      required: true,
      default: [],
      validate: {
        validator(nodes: IFlowNode[]) {
          const keys = new Set<string>();
          for (const node of nodes) {
            if (keys.has(node.nodeKey)) return false;
            keys.add(node.nodeKey);
          }
          return true;
        },
        message: 'flow nodes must have unique nodeKey values within a flow',
      },
    },
  },
  { ...baseSchemaOptions(true), collection: 'flows' },
);
FlowSchema.index({ accountId: 1 }, { name: 'idx_flows_account' });
FlowSchema.index(
  { accountId: 1 },
  {
    name: 'idx_flows_account_active',
    partialFilterExpression: { status: 'active' },
  },
);
FlowSchema.index(
  { userId: 1, triggerType: 1 },
  {
    name: 'idx_flows_active_trigger',
    partialFilterExpression: { status: 'active' },
  },
);

// --- flow_runs ---
export interface IFlowRun {
  _id: string;
  accountId: string;
  flowId: string;
  userId: string;
  contactId: string | null;
  conversationId: string | null;
  status: FlowRunStatus;
  currentNodeKey: string | null;
  lastPromptMessageId: string | null;
  vars: Record<string, unknown>;
  repromptCount: number;
  transitionSeq: number;
  startedAt: Date;
  lastAdvancedAt: Date;
  endedAt: Date | null;
  endReason: string | null;
}

const FlowRunSchema = new Schema<IFlowRun>(
  {
    _id: uuidIdField(),
    accountId: { type: String, required: true },
    flowId: { type: String, required: true },
    userId: { type: String, required: true },
    contactId: { type: String, default: null },
    conversationId: { type: String, default: null },
    status: { type: String, required: true, enum: FLOW_RUN_STATUSES, default: 'active' },
    currentNodeKey: { type: String, default: null },
    lastPromptMessageId: { type: String, default: null },
    vars: { type: Schema.Types.Mixed, required: true, default: {} },
    repromptCount: { type: Number, required: true, default: 0 },
    transitionSeq: { type: Number, required: true, default: 0 },
    startedAt: { type: Date, required: true, default: () => new Date() },
    lastAdvancedAt: { type: Date, required: true, default: () => new Date() },
    endedAt: { type: Date, default: null },
    endReason: { type: String, default: null },
  },
  { ...baseSchemaOptions(false), collection: 'flow_runs' },
);
FlowRunSchema.index({ accountId: 1 }, { name: 'idx_flow_runs_account' });
FlowRunSchema.index(
  { flowId: 1, startedAt: -1 },
  { name: 'idx_flow_runs_flow_started' },
);
FlowRunSchema.index(
  { lastAdvancedAt: 1 },
  {
    name: 'idx_flow_runs_active_advanced',
    partialFilterExpression: { status: 'active' },
  },
);
FlowRunSchema.index(
  { accountId: 1, contactId: 1 },
  {
    unique: true,
    name: 'idx_one_active_run_per_contact',
    partialFilterExpression: {
      status: 'active',
      contactId: { $type: 'string' },
    },
  },
);

// --- flow_run_events ---
export interface IFlowRunEvent {
  _id: string;
  accountId: string;
  flowRunId: string;
  eventType: FlowRunEventType;
  nodeKey: string | null;
  payload: Record<string, unknown>;
  createdAt: Date;
}

const FlowRunEventSchema = new Schema<IFlowRunEvent>(
  {
    _id: uuidIdField(),
    accountId: { type: String, required: true },
    flowRunId: { type: String, required: true },
    eventType: { type: String, required: true, enum: FLOW_RUN_EVENT_TYPES },
    nodeKey: { type: String, default: null },
    payload: { type: Schema.Types.Mixed, required: true, default: {} },
  },
  {
    ...baseSchemaOptions({ createdAt: 'createdAt', updatedAt: false }),
    collection: 'flow_run_events',
  },
);
FlowRunEventSchema.index({ accountId: 1 }, { name: 'idx_flow_run_events_account' });
FlowRunEventSchema.index(
  { flowRunId: 1, eventType: 1 },
  { name: 'idx_flow_run_events_run_type' },
);
FlowRunEventSchema.index(
  { flowRunId: 1, createdAt: -1 },
  { name: 'idx_flow_run_events_run_time' },
);

export const FlowModel: Model<IFlow> =
  (mongoose.models.Flow as Model<IFlow>) || mongoose.model<IFlow>('Flow', FlowSchema);

export const FlowRunModel: Model<IFlowRun> =
  (mongoose.models.FlowRun as Model<IFlowRun>) ||
  mongoose.model<IFlowRun>('FlowRun', FlowRunSchema);

export const FlowRunEventModel: Model<IFlowRunEvent> =
  (mongoose.models.FlowRunEvent as Model<IFlowRunEvent>) ||
  mongoose.model<IFlowRunEvent>('FlowRunEvent', FlowRunEventSchema);
