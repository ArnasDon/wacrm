import mongoose, { Schema, type Model } from 'mongoose';
import { baseSchemaOptions, uuidIdField } from '../schema-helpers';

export const AI_PROVIDERS = ['openai', 'anthropic', 'openai_compatible'] as const;
export type AiProvider = (typeof AI_PROVIDERS)[number];

export const AI_USAGE_MODES = ['auto_reply', 'draft'] as const;
export type AiUsageMode = (typeof AI_USAGE_MODES)[number];

// --- ai_configs ---
export interface IAiConfig {
  _id: string;
  accountId: string;
  createdBy: string | null;
  provider: AiProvider;
  model: string;
  apiKey: string; // AES-256-GCM encrypted
  embeddingsApiKey: string | null; // AES-256-GCM encrypted
  baseUrl: string | null;
  systemPrompt: string | null;
  handoffAgentId: string | null;
  isActive: boolean;
  autoReplyEnabled: boolean;
  autoReplyMaxPerConversation: number;
  createdAt: Date;
  updatedAt: Date;
}

const AiConfigSchema = new Schema<IAiConfig>(
  {
    _id: uuidIdField(),
    accountId: { type: String, required: true },
    createdBy: { type: String, default: null },
    provider: { type: String, required: true, enum: AI_PROVIDERS },
    model: { type: String, required: true },
    apiKey: { type: String, required: true },
    embeddingsApiKey: { type: String, default: null },
    baseUrl: { type: String, default: null },
    systemPrompt: { type: String, default: null },
    handoffAgentId: { type: String, default: null },
    isActive: { type: Boolean, required: true, default: false },
    autoReplyEnabled: { type: Boolean, required: true, default: false },
    autoReplyMaxPerConversation: {
      type: Number,
      required: true,
      default: 3,
      min: 1,
      max: 20,
      validate: {
        validator: Number.isInteger,
        message: 'autoReplyMaxPerConversation must be an integer between 1 and 20',
      },
    },
  },
  { ...baseSchemaOptions(true), collection: 'ai_configs' },
);
AiConfigSchema.pre('validate', function () {
  if (this.provider === 'openai_compatible') {
    if (typeof this.baseUrl !== 'string' || this.baseUrl.trim().length === 0) {
      this.invalidate('baseUrl', 'baseUrl is required when provider is openai_compatible');
    }
  }
});
AiConfigSchema.index({ accountId: 1 }, { unique: true, name: 'ai_configs_account_id_key' });

// --- ai_knowledge_documents ---
export interface IAiKnowledgeDocument {
  _id: string;
  accountId: string;
  createdBy: string | null;
  title: string;
  content: string;
  createdAt: Date;
  updatedAt: Date;
}

const AiKnowledgeDocumentSchema = new Schema<IAiKnowledgeDocument>(
  {
    _id: uuidIdField(),
    accountId: { type: String, required: true },
    createdBy: { type: String, default: null },
    title: { type: String, required: true },
    content: { type: String, required: true },
  },
  { ...baseSchemaOptions(true), collection: 'ai_knowledge_documents' },
);
AiKnowledgeDocumentSchema.index({ accountId: 1 }, { name: 'ai_knowledge_documents_account_id_idx' });

// --- ai_knowledge_chunks ---
export interface IAiKnowledgeChunk {
  _id: string;
  accountId: string;
  documentId: string;
  chunkIndex: number;
  content: string;
  embedding: number[] | null;
  createdAt: Date;
}

const AiKnowledgeChunkSchema = new Schema<IAiKnowledgeChunk>(
  {
    _id: uuidIdField(),
    accountId: { type: String, required: true },
    documentId: { type: String, required: true },
    chunkIndex: { type: Number, required: true, default: 0 },
    content: { type: String, required: true },
    embedding: { type: [Number], default: null },
  },
  {
    ...baseSchemaOptions({ createdAt: 'createdAt', updatedAt: false }),
    collection: 'ai_knowledge_chunks',
  },
);
AiKnowledgeChunkSchema.index({ accountId: 1 }, { name: 'ai_knowledge_chunks_account_id_idx' });
AiKnowledgeChunkSchema.index({ documentId: 1 }, { name: 'ai_knowledge_chunks_document_id_idx' });
// Lexical fallback index for dev/local testing; Atlas / mongot uses Search & Vector Search indexes.
AiKnowledgeChunkSchema.index({ content: 'text' }, { name: 'ai_knowledge_chunks_text_idx' });

// --- ai_usage_log ---
export interface IAiUsageLog {
  _id: string;
  accountId: string;
  conversationId: string | null;
  mode: AiUsageMode;
  provider: AiProvider;
  model: string;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  createdAt: Date;
}

const AiUsageLogSchema = new Schema<IAiUsageLog>(
  {
    _id: uuidIdField(),
    accountId: { type: String, required: true },
    conversationId: { type: String, default: null },
    mode: { type: String, required: true, enum: AI_USAGE_MODES },
    provider: { type: String, required: true, enum: AI_PROVIDERS },
    model: { type: String, required: true },
    promptTokens: { type: Number, required: true, default: 0 },
    completionTokens: { type: Number, required: true, default: 0 },
    totalTokens: { type: Number, required: true, default: 0 },
  },
  {
    ...baseSchemaOptions({ createdAt: 'createdAt', updatedAt: false }),
    collection: 'ai_usage_log',
  },
);
AiUsageLogSchema.index(
  { accountId: 1, createdAt: -1 },
  { name: 'idx_ai_usage_log_account_created' },
);

export const AiConfigModel: Model<IAiConfig> =
  (mongoose.models.AiConfig as Model<IAiConfig>) ||
  mongoose.model<IAiConfig>('AiConfig', AiConfigSchema);

export const AiKnowledgeDocumentModel: Model<IAiKnowledgeDocument> =
  (mongoose.models.AiKnowledgeDocument as Model<IAiKnowledgeDocument>) ||
  mongoose.model<IAiKnowledgeDocument>('AiKnowledgeDocument', AiKnowledgeDocumentSchema);

export const AiKnowledgeChunkModel: Model<IAiKnowledgeChunk> =
  (mongoose.models.AiKnowledgeChunk as Model<IAiKnowledgeChunk>) ||
  mongoose.model<IAiKnowledgeChunk>('AiKnowledgeChunk', AiKnowledgeChunkSchema);

export const AiUsageLogModel: Model<IAiUsageLog> =
  (mongoose.models.AiUsageLog as Model<IAiUsageLog>) ||
  mongoose.model<IAiUsageLog>('AiUsageLog', AiUsageLogSchema);
