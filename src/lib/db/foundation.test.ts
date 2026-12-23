import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { connectDb, disconnectDb, mongoose } from './mongoose';
import { withTransaction } from './transaction';
import { isMongoDuplicateKeyError, newUuid } from './schema-helpers';
import {
  ALL_MODELS,
  AccountInvitationModel,
  AccountModel,
  AiConfigModel,
  AutomationLogModel,
  AutomationModel,
  AutomationPendingExecutionModel,
  BroadcastModel,
  BroadcastRecipientModel,
  ContactModel,
  ContactNoteModel,
  ConversationModel,
  CustomFieldModel,
  DealModel,
  FlowModel,
  FlowRunEventModel,
  FlowRunModel,
  MediaAssetModel,
  MessageModel,
  MessageReactionModel,
  NotificationModel,
  PipelineModel,
  PipelineStageModel,
  QuickReplyModel,
  TagModel,
  WhatsappConfigModel,
} from './models';
import {
  assertAccountId,
  deleteAutomationWithIntegrity,
  deleteContactWithIntegrity,
  deleteCustomFieldWithIntegrity,
  deleteFlowWithIntegrity,
  deleteMessageWithIntegrity,
  deleteTagWithIntegrity,
} from './repositories/integrity';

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

describe('MongoDB + Mongoose Phase 1 foundation (replica set)', () => {
  it('exposes string UUID _id as id in JSON output and strips _id/__v', async () => {
    const account = await AccountModel.create({
      name: 'Acme',
      ownerUserId: newUuid(),
    });
    const json = account.toJSON() as unknown as Record<string, unknown>;
    expect(typeof json.id).toBe('string');
    expect(json.id).toBe(account._id);
    expect(json._id).toBeUndefined();
    expect(json.__v).toBeUndefined();
    expect(json.defaultCurrency).toBe('USD');
    expect(json.replyTargetMinutes).toBe(5);
  });

  it('rolls back all writes when withTransaction throws', async () => {
    const ownerId = newUuid();
    await expect(
      withTransaction(async (session) => {
        const [acc] = await AccountModel.create(
          [{ name: 'Rollback Inc', ownerUserId: ownerId }],
          { session },
        );
        await ContactModel.create(
          [
            {
              accountId: acc._id,
              userId: ownerId,
              phone: '+15551234567',
              name: 'Ghost',
            },
          ],
          { session },
        );
        throw new Error('force abort');
      }),
    ).rejects.toThrow('force abort');

    expect(await AccountModel.countDocuments()).toBe(0);
    expect(await ContactModel.countDocuments()).toBe(0);
  });

  it('enforces unique & partial-unique indexes accurately', async () => {
    const ownerA = newUuid();
    const ownerB = newUuid();
    const accA = await AccountModel.create({ name: 'A', ownerUserId: ownerA });
    const accB = await AccountModel.create({ name: 'B', ownerUserId: ownerB });

    // One account per owner
    await expect(AccountModel.create({ name: 'A2', ownerUserId: ownerA })).rejects.toSatisfy(
      isMongoDuplicateKeyError,
    );

    // Contacts: multiple empty phoneNormalized allowed (BSUID-only contacts)
    await ContactModel.create({ accountId: accA._id, userId: ownerA, phone: '', waUserId: 'bsuid-1' });
    await ContactModel.create({ accountId: accA._id, userId: ownerA, phone: '', waUserId: 'bsuid-2' });

    // Contacts: duplicate non-empty phoneNormalized blocked within same account, allowed across accounts
    await ContactModel.create({ accountId: accA._id, userId: ownerA, phone: '+1 (555) 111-2222' });
    await expect(
      ContactModel.create({ accountId: accA._id, userId: ownerA, phone: '15551112222' }),
    ).rejects.toSatisfy(isMongoDuplicateKeyError);
    await ContactModel.create({ accountId: accB._id, userId: ownerB, phone: '+1 555-111-2222' });

    // Contacts: duplicate waUserId blocked within same account
    await expect(
      ContactModel.create({ accountId: accA._id, userId: ownerA, phone: '', waUserId: 'bsuid-1' }),
    ).rejects.toSatisfy(isMongoDuplicateKeyError);

    // WhatsApp config: phoneNumberId globally unique
    await WhatsappConfigModel.create({
      accountId: accA._id,
      userId: ownerA,
      phoneNumberId: 'pn-global-1',
      accessToken: 'enc',
    });
    await expect(
      WhatsappConfigModel.create({
        accountId: accB._id,
        userId: ownerB,
        phoneNumberId: 'pn-global-1',
        accessToken: 'enc',
      }),
    ).rejects.toSatisfy(isMongoDuplicateKeyError);

    // Messages: multiple null messageIds allowed, duplicate (conversationId, messageId) blocked
    const c = await ContactModel.findOne({ accountId: accA._id, waUserId: 'bsuid-1' });
    const conv = await ConversationModel.create({
      accountId: accA._id,
      userId: ownerA,
      contactId: c!._id,
    });
    await MessageModel.create({ accountId: accA._id, conversationId: conv._id, senderType: 'agent', messageId: null });
    await MessageModel.create({ accountId: accA._id, conversationId: conv._id, senderType: 'agent', messageId: null });
    const m1 = await MessageModel.create({
      accountId: accA._id,
      conversationId: conv._id,
      senderType: 'customer',
      messageId: 'wamid.1',
    });
    await expect(
      MessageModel.create({
        accountId: accA._id,
        conversationId: conv._id,
        senderType: 'customer',
        messageId: 'wamid.1',
      }),
    ).rejects.toSatisfy(isMongoDuplicateKeyError);

    // Reactions: only one agent reaction per message
    await MessageReactionModel.create({
      accountId: accA._id,
      messageId: m1._id,
      conversationId: conv._id,
      actorType: 'agent',
      actorId: ownerA,
      emoji: '👍',
    });
    await expect(
      MessageReactionModel.create({
        accountId: accA._id,
        messageId: m1._id,
        conversationId: conv._id,
        actorType: 'agent',
        actorId: newUuid(),
        emoji: '❤️',
      }),
    ).rejects.toSatisfy(isMongoDuplicateKeyError);

    // Pending automation wait uniqueness (migration 065)
    const auto = await AutomationModel.create({
      accountId: accA._id,
      userId: ownerA,
      name: 'Wait test',
      triggerType: 'inbound_message',
      steps: [{ _id: newUuid(), stepType: 'wait', position: 0, stepConfig: {} }],
    });
    const stepId = auto.steps[0]._id;
    await AutomationPendingExecutionModel.create({
      accountId: accA._id,
      automationId: auto._id,
      userId: ownerA,
      contactId: c!._id,
      parkedStepId: stepId,
      nextStepPosition: 1,
      status: 'pending',
      runAt: new Date(),
    });
    await expect(
      AutomationPendingExecutionModel.create({
        accountId: accA._id,
        automationId: auto._id,
        userId: ownerA,
        contactId: c!._id,
        parkedStepId: stepId,
        nextStepPosition: 1,
        status: 'pending',
        runAt: new Date(),
      }),
    ).rejects.toSatisfy(isMongoDuplicateKeyError);

    // Flow runs: one active per (accountId, contactId), multiple completed allowed
    const flow = await FlowModel.create({
      accountId: accA._id,
      userId: ownerA,
      name: 'Welcome',
      triggerType: 'keyword',
      nodes: [{ _id: newUuid(), nodeKey: 'start', nodeType: 'start', positionX: 0, positionY: 0 }],
    });
    await FlowRunModel.create({
      accountId: accA._id,
      flowId: flow._id,
      userId: ownerA,
      contactId: c!._id,
      status: 'active',
    });
    await expect(
      FlowRunModel.create({
        accountId: accA._id,
        flowId: flow._id,
        userId: ownerA,
        contactId: c!._id,
        status: 'active',
      }),
    ).rejects.toSatisfy(isMongoDuplicateKeyError);
    await FlowRunModel.create({
      accountId: accA._id,
      flowId: flow._id,
      userId: ownerA,
      contactId: c!._id,
      status: 'completed',
    });

    // MediaAsset logicalKey unique
    await MediaAssetModel.create({
      accountId: accA._id,
      bucket: 'chat-media',
      path: `account-${accA._id}/a.png`,
      logicalKey: `chat-media/account-${accA._id}/a.png`,
      publicId: 'wacrm/a',
      resourceType: 'image',
      mimeType: 'image/png',
      bytes: 123,
    });
    await expect(
      MediaAssetModel.create({
        accountId: accA._id,
        bucket: 'chat-media',
        path: `account-${accA._id}/a.png`,
        logicalKey: `chat-media/account-${accA._id}/a.png`,
        publicId: 'wacrm/a2',
        resourceType: 'image',
        mimeType: 'image/png',
        bytes: 123,
      }),
    ).rejects.toSatisfy(isMongoDuplicateKeyError);
  });

  it('enforces CHECK-equivalent schema validators', async () => {
    const accountId = newUuid();
    const userId = newUuid();

    await expect(
      AccountModel.create({ name: 'Bad', ownerUserId: userId, defaultCurrency: 'usd' }),
    ).rejects.toThrow();
    await expect(
      AccountModel.create({ name: 'Bad', ownerUserId: userId, replyTargetMinutes: 0 }),
    ).rejects.toThrow();
    await expect(
      AccountInvitationModel.create({
        accountId,
        tokenHash: 'hash-1',
        role: 'owner' as unknown as 'admin',
        expiresAt: new Date(Date.now() + 60_000),
      }),
    ).rejects.toThrow();
    await expect(
      AiConfigModel.create({
        accountId,
        provider: 'openai_compatible',
        model: 'llama3',
        apiKey: 'enc',
        baseUrl: '   ',
      }),
    ).rejects.toThrow();
    await expect(
      QuickReplyModel.create({
        accountId,
        userId,
        title: 'Empty text',
        kind: 'text',
        contentText: '   ',
      }),
    ).rejects.toThrow();
    await expect(
      ContactModel.create({
        accountId,
        userId,
        phone: '+15550000000',
        referralSource: { blob: 'x'.repeat(17_000) },
      }),
    ).rejects.toThrow();
    await expect(
      FlowModel.create({
        accountId,
        userId,
        name: 'Dup nodeKey',
        triggerType: 'keyword',
        nodes: [
          { _id: newUuid(), nodeKey: 'n1', nodeType: 'start', positionX: 0, positionY: 0 },
          { _id: newUuid(), nodeKey: 'n1', nodeType: 'end', positionX: 1, positionY: 1 },
        ],
      }),
    ).rejects.toThrow();
  });

  it('enforces cascade, set-null, and cross-account isolation on deletes', async () => {
    const ownerA = newUuid();
    const ownerB = newUuid();
    const accA = await AccountModel.create({ name: 'A', ownerUserId: ownerA });
    const accB = await AccountModel.create({ name: 'B', ownerUserId: ownerB });

    const tag = await TagModel.create({ accountId: accA._id, userId: ownerA, name: 'VIP' });
    const field = await CustomFieldModel.create({
      accountId: accA._id,
      userId: ownerA,
      fieldName: 'city',
    });
    const contactA = await ContactModel.create({
      accountId: accA._id,
      userId: ownerA,
      phone: '+15550001111',
      tagIds: [tag._id],
      customValues: { [field._id]: 'Delhi' },
    });
    const contactB = await ContactModel.create({
      accountId: accB._id,
      userId: ownerB,
      phone: '+15550002222',
    });

    // Cross-account delete MUST do nothing
    expect(() => assertAccountId('')).toThrow();
    expect(await deleteContactWithIntegrity(accB._id, contactA._id)).toBe(false);
    expect(await ContactModel.findById(contactA._id)).not.toBeNull();

    // Tag & custom field deletes clean embedded references
    expect(await deleteTagWithIntegrity(accA._id, tag._id)).toBe(true);
    expect(await deleteCustomFieldWithIntegrity(accA._id, field._id)).toBe(true);
    const refreshedA = await ContactModel.findById(contactA._id).lean();
    expect(refreshedA?.tagIds).toEqual([]);
    expect((refreshedA?.customValues ?? {})[field._id]).toBeUndefined();

    // Build dependent records for contactA
    const conv = await ConversationModel.create({
      accountId: accA._id,
      userId: ownerA,
      contactId: contactA._id,
    });
    const msg1 = await MessageModel.create({
      accountId: accA._id,
      conversationId: conv._id,
      senderType: 'customer',
      messageId: 'w1',
    });
    const msg2 = await MessageModel.create({
      accountId: accA._id,
      conversationId: conv._id,
      senderType: 'agent',
      replyToMessageId: msg1._id,
    });
    await MessageReactionModel.create({
      accountId: accA._id,
      messageId: msg1._id,
      conversationId: conv._id,
      actorType: 'customer',
      actorId: contactA._id,
      emoji: '👍',
    });
    await ContactNoteModel.create({
      accountId: accA._id,
      contactId: contactA._id,
      userId: ownerA,
      noteText: 'Note',
    });
    const pipeline = await PipelineModel.create({
      accountId: accA._id,
      userId: ownerA,
      name: 'Sales',
    });
    const stage = await PipelineStageModel.create({
      accountId: accA._id,
      pipelineId: pipeline._id,
      name: 'New',
    });
    const deal = await DealModel.create({
      accountId: accA._id,
      userId: ownerA,
      pipelineId: pipeline._id,
      stageId: stage._id,
      contactId: contactA._id,
      title: 'Big deal',
    });
    const broadcast = await BroadcastModel.create({
      accountId: accA._id,
      userId: ownerA,
      name: 'Promo',
      templateName: 'tpl',
    });
    const recipient = await BroadcastRecipientModel.create({
      accountId: accA._id,
      broadcastId: broadcast._id,
      contactId: contactA._id,
    });
    const notif = await NotificationModel.create({
      accountId: accA._id,
      userId: ownerA,
      conversationId: conv._id,
      contactId: contactA._id,
      title: 'Assigned',
    });
    const auto = await AutomationModel.create({
      accountId: accA._id,
      userId: ownerA,
      name: 'A',
      triggerType: 'inbound',
    });
    const autoLog = await AutomationLogModel.create({
      accountId: accA._id,
      automationId: auto._id,
      userId: ownerA,
      contactId: contactA._id,
      triggerEvent: 'msg',
      status: 'success',
    });
    const flow = await FlowModel.create({
      accountId: accA._id,
      userId: ownerA,
      name: 'F',
      triggerType: 'manual',
    });
    const run = await FlowRunModel.create({
      accountId: accA._id,
      flowId: flow._id,
      userId: ownerA,
      contactId: contactA._id,
      conversationId: conv._id,
    });
    await FlowRunEventModel.create({
      accountId: accA._id,
      flowRunId: run._id,
      eventType: 'started',
    });

    // Message delete cascades reactions & nulls replyToMessageId
    expect(await deleteMessageWithIntegrity(accA._id, msg1._id)).toBe(true);
    expect((await MessageModel.findById(msg2._id).lean())?.replyToMessageId).toBeNull();
    expect(await MessageReactionModel.countDocuments({ messageId: msg1._id })).toBe(0);

    // Contact delete cascades conv/messages/notes/notifications and nulls deals/recipients/logs/runs
    expect(await deleteContactWithIntegrity(accA._id, contactA._id)).toBe(true);
    expect(await ConversationModel.findById(conv._id)).toBeNull();
    expect(await MessageModel.findById(msg2._id)).toBeNull();
    expect(await ContactNoteModel.countDocuments({ contactId: contactA._id })).toBe(0);
    expect(await NotificationModel.findById(notif._id)).toBeNull();
    expect((await DealModel.findById(deal._id).lean())?.contactId).toBeNull();
    expect((await BroadcastRecipientModel.findById(recipient._id).lean())?.contactId).toBeNull();
    expect((await AutomationLogModel.findById(autoLog._id).lean())?.contactId).toBeNull();
    expect((await FlowRunModel.findById(run._id).lean())?.contactId).toBeNull();
    expect((await FlowRunModel.findById(run._id).lean())?.conversationId).toBeNull();

    // Automation & flow deletes cascade children
    expect(await deleteAutomationWithIntegrity(accA._id, auto._id)).toBe(true);
    expect(await AutomationLogModel.countDocuments({ automationId: auto._id })).toBe(0);
    expect(await deleteFlowWithIntegrity(accA._id, flow._id)).toBe(true);
    expect(await FlowRunModel.countDocuments({ flowId: flow._id })).toBe(0);
    expect(await FlowRunEventModel.countDocuments({ flowRunId: run._id })).toBe(0);

    // Account B untouched
    expect(await ContactModel.findById(contactB._id)).not.toBeNull();
  });
});
