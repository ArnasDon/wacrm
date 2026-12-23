import { connectDb } from '../mongoose';
import { newUuid } from '../schema-helpers';
import { withTransaction } from '../transaction';
import {
  AiConfigModel,
  AiKnowledgeChunkModel,
  AiKnowledgeDocumentModel,
  AiUsageLogModel,
  ConversationModel,
  ProfileModel,
  type AiProvider,
  type AiUsageMode,
  type IAiConfig,
  type IAiKnowledgeDocument,
  type IAiUsageLog,
} from '../models';
import { assertAccountId, deleteKnowledgeDocumentWithIntegrity } from './integrity';

export const AI_SEARCH_INDEX_NAME = 'ai_knowledge_fts_idx';
export const AI_VECTOR_INDEX_NAME = 'ai_knowledge_vector_idx';

export interface AiConfigDto {
  id: string;
  account_id: string;
  created_by: string | null;
  provider: AiProvider;
  model: string;
  api_key: string;
  embeddings_api_key: string | null;
  base_url: string | null;
  system_prompt: string | null;
  handoff_agent_id: string | null;
  is_active: boolean;
  auto_reply_enabled: boolean;
  auto_reply_max_per_conversation: number;
  created_at: string;
  updated_at: string;
}

export function toAiConfigDto(doc: IAiConfig): AiConfigDto {
  return {
    id: doc._id,
    account_id: doc.accountId,
    created_by: doc.createdBy ?? null,
    provider: doc.provider,
    model: doc.model,
    api_key: doc.apiKey,
    embeddings_api_key: doc.embeddingsApiKey ?? null,
    base_url: doc.baseUrl ?? null,
    system_prompt: doc.systemPrompt ?? null,
    handoff_agent_id: doc.handoffAgentId ?? null,
    is_active: doc.isActive,
    auto_reply_enabled: doc.autoReplyEnabled,
    auto_reply_max_per_conversation: doc.autoReplyMaxPerConversation,
    created_at: doc.createdAt.toISOString(),
    updated_at: doc.updatedAt.toISOString(),
  };
}

export async function getAiConfig(accountId: string): Promise<AiConfigDto | null> {
  assertAccountId(accountId);
  await connectDb();
  const doc = await AiConfigModel.findOne({ accountId }).lean();
  return doc ? toAiConfigDto(doc) : null;
}

export async function upsertAiConfig(
  accountId: string,
  userId: string,
  input: {
    provider: AiProvider;
    model: string;
    apiKey: string;
    embeddingsApiKey?: string | null;
    baseUrl?: string | null;
    systemPrompt?: string | null;
    handoffAgentId?: string | null;
    isActive?: boolean;
    autoReplyEnabled?: boolean;
    autoReplyMaxPerConversation?: number;
  },
): Promise<AiConfigDto> {
  assertAccountId(accountId);
  await connectDb();
  const doc = await AiConfigModel.findOneAndUpdate(
    { accountId },
    {
      $set: {
        provider: input.provider,
        model: input.model,
        apiKey: input.apiKey,
        ...(input.embeddingsApiKey !== undefined
          ? { embeddingsApiKey: input.embeddingsApiKey }
          : {}),
        ...(input.baseUrl !== undefined ? { baseUrl: input.baseUrl } : {}),
        ...(input.systemPrompt !== undefined ? { systemPrompt: input.systemPrompt } : {}),
        ...(input.handoffAgentId !== undefined ? { handoffAgentId: input.handoffAgentId } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        ...(input.autoReplyEnabled !== undefined
          ? { autoReplyEnabled: input.autoReplyEnabled }
          : {}),
        ...(input.autoReplyMaxPerConversation !== undefined
          ? { autoReplyMaxPerConversation: input.autoReplyMaxPerConversation }
          : {}),
      },
      $setOnInsert: {
        _id: newUuid(),
        accountId,
        createdBy: userId,
      },
    },
    { upsert: true, returnDocument: 'after', runValidators: true },
  ).lean();
  return toAiConfigDto(doc!);
}

/**
 * Replaces public.claim_ai_reply_slot RPC (migration 053).
 * Preserves ALL three atomic guards:
 *   1. aiReplyCount < maxReplies
 *   2. !aiAutoreplyDisabled
 *   3. assignedAgentId === null
 */
export async function claimAiReplySlot(
  accountId: string,
  conversationId: string,
  maxReplies: number,
): Promise<boolean> {
  assertAccountId(accountId);
  if (maxReplies <= 0) return false;
  await connectDb();

  const updated = await ConversationModel.findOneAndUpdate(
    {
      _id: conversationId,
      accountId,
      aiReplyCount: { $lt: maxReplies },
      aiAutoreplyDisabled: false,
      assignedAgentId: null,
    },
    { $inc: { aiReplyCount: 1 } },
    { returnDocument: 'after' },
  ).lean();

  return Boolean(updated);
}

// --- knowledge documents & chunks ---
export async function createKnowledgeDocumentWithChunks(
  accountId: string,
  userId: string,
  input: {
    title: string;
    content: string;
    chunks: Array<{ content: string; embedding?: number[] | null }>;
  },
): Promise<{ document: IAiKnowledgeDocument; chunkCount: number }> {
  assertAccountId(accountId);
  return withTransaction(async (session) => {
    const docId = newUuid();
    const [doc] = await AiKnowledgeDocumentModel.create(
      [
        {
          _id: docId,
          accountId,
          createdBy: userId,
          title: input.title,
          content: input.content,
        },
      ],
      { session },
    );

    if (input.chunks.length > 0) {
      await AiKnowledgeChunkModel.insertMany(
        input.chunks.map((c, idx) => ({
          _id: newUuid(),
          accountId,
          documentId: docId,
          chunkIndex: idx,
          content: c.content,
          embedding: c.embedding ?? null,
        })),
        { session },
      );
    }

    return {
      document: doc.toObject() as unknown as IAiKnowledgeDocument,
      chunkCount: input.chunks.length,
    };
  });
}

export async function isAccountMember(accountId: string, userId: string): Promise<boolean> {
  assertAccountId(accountId);
  await connectDb();
  return Boolean(await ProfileModel.exists({ accountId, userId }));
}

export async function deleteAiConfig(accountId: string): Promise<boolean> {
  assertAccountId(accountId);
  await connectDb();
  const res = await AiConfigModel.deleteOne({ accountId });
  return res.deletedCount === 1;
}

export async function listAiUsageRows(
  accountId: string,
  since: Date,
  limit = 10_001,
): Promise<
  Array<{
    created_at: string;
    mode: AiUsageMode;
    provider: string;
    model: string;
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  }>
> {
  assertAccountId(accountId);
  await connectDb();
  const rows = await AiUsageLogModel.find({
    accountId,
    createdAt: { $gte: since },
  })
    .sort({ createdAt: -1, _id: -1 })
    .limit(limit)
    .select('createdAt mode provider model promptTokens completionTokens totalTokens')
    .lean();
  return rows.map((r) => ({
    created_at: r.createdAt.toISOString(),
    mode: r.mode,
    provider: r.provider,
    model: r.model,
    prompt_tokens: r.promptTokens,
    completion_tokens: r.completionTokens,
    total_tokens: r.totalTokens,
  }));
}

export async function listKnowledgeDocuments(accountId: string) {
  assertAccountId(accountId);
  await connectDb();
  const rows = await AiKnowledgeDocumentModel.find({ accountId })
    .sort({ updatedAt: -1 })
    .select('_id title updatedAt')
    .lean();
  return rows.map((d) => ({
    id: d._id,
    title: d.title,
    updated_at: d.updatedAt.toISOString(),
  }));
}

export async function listKnowledgeDocumentsWithContent(accountId: string) {
  assertAccountId(accountId);
  await connectDb();
  const rows = await AiKnowledgeDocumentModel.find({ accountId })
    .select('_id content')
    .lean();
  return rows.map((d) => ({ id: d._id, content: d.content }));
}

export async function getKnowledgeDocumentById(accountId: string, documentId: string) {
  assertAccountId(accountId);
  await connectDb();
  const d = await AiKnowledgeDocumentModel.findOne({ _id: documentId, accountId })
    .select('_id title content updatedAt')
    .lean();
  if (!d) return null;
  return {
    id: d._id,
    title: d.title,
    content: d.content,
    updated_at: d.updatedAt.toISOString(),
  };
}

export async function updateKnowledgeDocument(
  accountId: string,
  documentId: string,
  patch: { title?: string; content?: string },
) {
  assertAccountId(accountId);
  await connectDb();
  const set: Record<string, string> = {};
  if (patch.title !== undefined) set.title = patch.title;
  if (patch.content !== undefined) set.content = patch.content;
  const doc = await AiKnowledgeDocumentModel.findOneAndUpdate(
    { _id: documentId, accountId },
    { $set: set },
    { returnDocument: 'after', runValidators: true },
  )
    .select('_id title content updatedAt')
    .lean();
  if (!doc) return null;
  return {
    id: doc._id,
    title: doc.title,
    content: doc.content,
    updated_at: doc.updatedAt.toISOString(),
  };
}

export async function replaceKnowledgeDocumentChunks(
  accountId: string,
  documentId: string,
  chunks: Array<{ content: string; embedding?: number[] | null }>,
): Promise<number> {
  assertAccountId(accountId);
  return withTransaction(async (session) => {
    const exists = await AiKnowledgeDocumentModel.exists({ _id: documentId, accountId }).session(
      session,
    );
    if (!exists) return 0;
    await AiKnowledgeChunkModel.deleteMany({ accountId, documentId }).session(session);
    if (chunks.length > 0) {
      await AiKnowledgeChunkModel.insertMany(
        chunks.map((c, idx) => ({
          _id: newUuid(),
          accountId,
          documentId,
          chunkIndex: idx,
          content: c.content,
          embedding: c.embedding ?? null,
        })),
        { session },
      );
    }
    return chunks.length;
  });
}

export async function deleteKnowledgeDocument(
  accountId: string,
  documentId: string,
): Promise<boolean> {
  assertAccountId(accountId);
  await connectDb();
  return deleteKnowledgeDocumentWithIntegrity(accountId, documentId);
}

/**
 * MongoDB Search (`$search`) pipeline for Atlas / self-hosted `mongot`.
 */
export function buildKnowledgeSearchPipeline(
  accountId: string,
  query: string,
  matchCount: number,
) {
  return [
    {
      $search: {
        index: AI_SEARCH_INDEX_NAME,
        compound: {
          filter: [{ equals: { path: 'accountId', value: accountId } }],
          must: [{ text: { query, path: 'content' } }],
        },
      },
    },
    { $limit: Math.max(matchCount, 0) },
    { $project: { _id: 1, content: 1, rank: { $meta: 'searchScore' } } },
  ];
}

/**
 * MongoDB Vector Search (`$vectorSearch`) pipeline for Atlas / self-hosted `mongot`.
 */
export function buildKnowledgeVectorSearchPipeline(
  accountId: string,
  queryEmbedding: number[],
  matchCount: number,
) {
  const limit = Math.max(matchCount, 0);
  return [
    {
      $vectorSearch: {
        index: AI_VECTOR_INDEX_NAME,
        path: 'embedding',
        queryVector: queryEmbedding,
        numCandidates: Math.max(limit * 10, 50),
        limit,
        filter: { accountId },
      },
    },
    {
      $project: {
        _id: 1,
        content: 1,
        score: { $meta: 'vectorSearchScore' },
      },
    },
  ];
}

/**
 * Lexical knowledge search (replaces match_ai_knowledge_fts RPC).
 * Uses MongoDB Search `$search` when `useAtlasSearch` is true; otherwise falls back to
 * standard MongoDB `$text` index so lexical retrieval works with zero embeddings key or mongot.
 */
export async function matchAiKnowledgeLexical(
  accountId: string,
  query: string,
  matchCount: number,
  options: { useAtlasSearch?: boolean } = {},
): Promise<Array<{ id: string; content: string; rank: number }>> {
  assertAccountId(accountId);
  const trimmed = query.trim();
  const limit = Math.max(matchCount, 0);
  if (!trimmed || limit === 0) return [];
  await connectDb();

  if (options.useAtlasSearch) {
    const rows = await AiKnowledgeChunkModel.aggregate<{
      _id: string;
      content: string;
      rank: number;
    }>(buildKnowledgeSearchPipeline(accountId, trimmed, limit));
    return rows.map((r) => ({ id: r._id, content: r.content, rank: r.rank }));
  }

  const rows = await AiKnowledgeChunkModel.find(
    { accountId, $text: { $search: trimmed } },
    { content: 1, score: { $meta: 'textScore' } },
  )
    .sort({ score: { $meta: 'textScore' } })
    .limit(limit)
    .lean();

  return rows.map((r) => ({
    id: r._id,
    content: r.content,
    rank: Number((r as { score?: number }).score ?? 0),
  }));
}

// --- ai_usage_log ---
export async function logAiUsage(
  accountId: string,
  input: {
    conversationId?: string | null;
    mode: AiUsageMode;
    provider: AiProvider;
    model: string;
    promptTokens?: number;
    completionTokens?: number;
    totalTokens?: number;
  },
): Promise<IAiUsageLog> {
  assertAccountId(accountId);
  await connectDb();
  const promptTokens = input.promptTokens ?? 0;
  const completionTokens = input.completionTokens ?? 0;
  const doc = await AiUsageLogModel.create({
    _id: newUuid(),
    accountId,
    conversationId: input.conversationId ?? null,
    mode: input.mode,
    provider: input.provider,
    model: input.model,
    promptTokens,
    completionTokens,
    totalTokens: input.totalTokens ?? promptTokens + completionTokens,
  });
  return doc.toObject() as unknown as IAiUsageLog;
}

export async function summarizeAiUsage(
  accountId: string,
  since?: Date,
): Promise<{ requests: number; promptTokens: number; completionTokens: number; totalTokens: number }> {
  assertAccountId(accountId);
  await connectDb();
  const match: Record<string, unknown> = { accountId };
  if (since) match.createdAt = { $gte: since };
  const [row] = await AiUsageLogModel.aggregate<{
    requests: number;
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  }>([
    { $match: match },
    {
      $group: {
        _id: null,
        requests: { $sum: 1 },
        promptTokens: { $sum: '$promptTokens' },
        completionTokens: { $sum: '$completionTokens' },
        totalTokens: { $sum: '$totalTokens' },
      },
    },
    { $project: { _id: 0, requests: 1, promptTokens: 1, completionTokens: 1, totalTokens: 1 } },
  ]);
  return row ?? { requests: 0, promptTokens: 0, completionTokens: 0, totalTokens: 0 };
}
