import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { connectDb, disconnectDb, mongoose } from '../mongoose';
import { newUuid } from '../schema-helpers';
import { ALL_MODELS, AiKnowledgeChunkModel, ConversationModel } from '../models';
import { ensurePersonalAccountForUser } from './account.repo';
import {
  buildKnowledgeSearchPipeline,
  buildKnowledgeVectorSearchPipeline,
  claimAiReplySlot,
  createKnowledgeDocumentWithChunks,
  deleteKnowledgeDocument,
  logAiUsage,
  matchAiKnowledgeLexical,
  summarizeAiUsage,
  upsertAiConfig,
} from './ai.repo';

let replSet: MongoMemoryReplSet;

beforeAll(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
  });
  await connectDb(replSet.getUri());
  for (const model of ALL_MODELS) {
    await model.createCollection();
    await model.syncIndexes();
  }
}, 120_000);

afterAll(async () => {
  await disconnectDb();
  if (replSet) await replSet.stop();
});

beforeEach(async () => {
  const collections = mongoose.connection.collections;
  for (const key of Object.keys(collections)) {
    await collections[key].deleteMany({});
  }
});

describe('AI repository (Phase 3 Group 5, replica set)', () => {
  it('claimAiReplySlot enforces maxReplies, disabled flag, and unassigned guard concurrently', async () => {
    const owner = newUuid();
    const { account } = await ensurePersonalAccountForUser({ userId: owner, email: 'ai@test.com' });

    const conv = await ConversationModel.create({
      _id: newUuid(),
      accountId: account._id,
      userId: owner,
      contactId: newUuid(),
      aiAutoreplyDisabled: false,
      assignedAgentId: null,
      aiReplyCount: 0,
    });

    // 5 concurrent claims with maxReplies = 2 -> EXACTLY 2 succeed!
    const claims = await Promise.all(
      [1, 2, 3, 4, 5].map(() => claimAiReplySlot(account._id, conv._id, 2)),
    );
    expect(claims.filter(Boolean)).toHaveLength(2);
    expect((await ConversationModel.findById(conv._id))?.aiReplyCount).toBe(2);

    // Disabled guard blocks claim
    const disabledConv = await ConversationModel.create({
      _id: newUuid(),
      accountId: account._id,
      userId: owner,
      contactId: newUuid(),
      aiAutoreplyDisabled: true,
      assignedAgentId: null,
      aiReplyCount: 0,
    });
    expect(await claimAiReplySlot(account._id, disabledConv._id, 5)).toBe(false);

    // Assigned-agent guard blocks claim
    const assignedConv = await ConversationModel.create({
      _id: newUuid(),
      accountId: account._id,
      userId: owner,
      contactId: newUuid(),
      aiAutoreplyDisabled: false,
      assignedAgentId: owner,
      aiReplyCount: 0,
    });
    expect(await claimAiReplySlot(account._id, assignedConv._id, 5)).toBe(false);
  });

  it('supports lexical fallback search scoped by accountId, builds Atlas pipelines, cascades doc delete, and summarizes usage', async () => {
    const ownerA = newUuid();
    const ownerB = newUuid();
    const { account: accA } = await ensurePersonalAccountForUser({ userId: ownerA, email: 'a@test.com' });
    const { account: accB } = await ensurePersonalAccountForUser({ userId: ownerB, email: 'b@test.com' });

    await upsertAiConfig(accA._id, ownerA, {
      provider: 'openai',
      model: 'gpt-4o-mini',
      apiKey: 'enc-key',
      autoReplyEnabled: true,
      autoReplyMaxPerConversation: 3,
    });

    const createdA = await createKnowledgeDocumentWithChunks(accA._id, ownerA, {
      title: 'Refund Policy',
      content: 'Full refunds within 30 days.',
      chunks: [
        { content: 'Customers receive full refunds within 30 days of purchase.' },
        { content: 'Shipping takes 3 to 5 business days.' },
      ],
    });
    await createKnowledgeDocumentWithChunks(accB._id, ownerB, {
      title: 'Secret B',
      content: 'Refunds are strictly forbidden in account B.',
      chunks: [{ content: 'Refunds are strictly forbidden in account B.' }],
    });

    // Lexical fallback finds ONLY account A's chunk
    const hits = await matchAiKnowledgeLexical(accA._id, 'refunds', 5);
    expect(hits).toHaveLength(1);
    expect(hits[0].content).toContain('30 days');

    // Atlas Search & Vector Search pipeline builders scope by accountId
    const searchPipe = buildKnowledgeSearchPipeline(accA._id, 'refunds', 5);
    expect(searchPipe[0]).toMatchObject({
      $search: { compound: { filter: [{ equals: { path: 'accountId', value: accA._id } }] } },
    });
    const vecPipe = buildKnowledgeVectorSearchPipeline(accA._id, [0.1, 0.2], 5);
    expect(vecPipe[0]).toMatchObject({
      $vectorSearch: { filter: { accountId: accA._id }, limit: 5 },
    });

    // Delete cascades chunks
    const docId = (createdA.document as unknown as { id: string }).id;
    expect(await deleteKnowledgeDocument(accA._id, docId)).toBe(true);
    expect(await AiKnowledgeChunkModel.countDocuments({ accountId: accA._id })).toBe(0);

    // Usage aggregation
    await logAiUsage(accA._id, {
      mode: 'auto_reply',
      provider: 'openai',
      model: 'gpt-4o-mini',
      promptTokens: 100,
      completionTokens: 50,
    });
    await logAiUsage(accA._id, {
      mode: 'draft',
      provider: 'openai',
      model: 'gpt-4o-mini',
      promptTokens: 40,
      completionTokens: 10,
    });
    expect(await summarizeAiUsage(accA._id)).toEqual({
      requests: 2,
      promptTokens: 140,
      completionTokens: 60,
      totalTokens: 200,
    });
  });
});
