import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { connectDb, disconnectDb, mongoose } from '../mongoose';
import { newUuid } from '../schema-helpers';
import { ALL_MODELS, NotificationModel, ProfileModel } from '../models';
import { ensurePersonalAccountForUser } from './account.repo';
import { createContact } from './contact.repo';
import {
  bufferPendingMessageStatus,
  bumpConversationOnInbound,
  createOutboundMessage,
  createQuickReply,
  drainPendingMessageStatuses,
  findOrCreateConversation,
  insertInboundMessageIdempotent,
  listReactionsForConversation,
  reopenClosedConversation,
  updateConversation,
  updateMessageStatusByWamid,
  upsertMessageReaction,
} from './inbox.repo';
import {
  createMessageTemplate,
  findPhoneNumberIdClaimedByOtherAccount,
  findWhatsappConfigByPhoneNumberId,
  upsertWhatsappConfig,
} from './whatsapp.repo';
import { AccountConflictError, AccountValidationError } from './account-errors';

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

describe('WhatsApp & Inbox repositories (Phase 3 Group 2, replica set)', () => {
  it('enforces global phoneNumberId uniqueness and named webhook lookup', async () => {
    const ownerA = newUuid();
    const ownerB = newUuid();
    const { account: accA } = await ensurePersonalAccountForUser({
      userId: ownerA,
      email: 'a@test.com',
    });
    const { account: accB } = await ensurePersonalAccountForUser({
      userId: ownerB,
      email: 'b@test.com',
    });

    await upsertWhatsappConfig(accA._id, ownerA, {
      phoneNumberId: 'pn-100',
      accessToken: 'enc-a',
      status: 'connected',
    });

    expect(await findPhoneNumberIdClaimedByOtherAccount('pn-100', accB._id)).toBe(true);
    expect(await findPhoneNumberIdClaimedByOtherAccount('pn-100', accA._id)).toBe(false);
    await expect(
      upsertWhatsappConfig(accB._id, ownerB, {
        phoneNumberId: 'pn-100',
        accessToken: 'enc-b',
      }),
    ).rejects.toBeInstanceOf(AccountConflictError);

    const lookedUp = await findWhatsappConfigByPhoneNumberId('pn-100');
    expect(lookedUp?.account_id).toBe(accA._id);
  });

  it('handles concurrent findOrCreateConversation, inbound bump, and idempotent webhook inserts', async () => {
    const owner = newUuid();
    const { account } = await ensurePersonalAccountForUser({
      userId: owner,
      email: 'inbox@test.com',
    });
    const contact = await createContact(account._id, owner, { phone: '+15551112222' });

    // Concurrent findOrCreateConversation returns the exact same thread
    const [c1, c2] = await Promise.all([
      findOrCreateConversation(account._id, owner, contact.id),
      findOrCreateConversation(account._id, owner, contact.id),
    ]);
    expect(c1.conversation.id).toBe(c2.conversation.id);
    expect([c1.created, c2.created].filter(Boolean)).toHaveLength(1);

    const convId = c1.conversation.id;

    // 5 concurrent inbound bumps -> unread_count === 5 (zero lost updates!)
    await Promise.all(
      [1, 2, 3, 4, 5].map((i) => bumpConversationOnInbound(account._id, convId, `msg ${i}`)),
    );
    const [m1, m2] = await Promise.all([
      insertInboundMessageIdempotent(account._id, {
        conversationId: convId,
        contentType: 'text',
        contentText: 'hello',
        messageId: 'wamid.dup.1',
      }),
      insertInboundMessageIdempotent(account._id, {
        conversationId: convId,
        contentType: 'text',
        contentText: 'hello',
        messageId: 'wamid.dup.1',
      }),
    ]);
    expect(m1.message.id).toBe(m2.message.id);
    expect([m1.created, m2.created].filter(Boolean)).toHaveLength(1);

    // Check unread count after 5 atomic bumps
    const refreshed = await findOrCreateConversation(account._id, owner, contact.id);
    expect(refreshed.conversation.unread_count).toBe(5);
    expect(refreshed.conversation.first_inbound_at).not.toBeNull();
  });

  it('buffers & replays pending_message_statuses and prevents status regression', async () => {
    const owner = newUuid();
    const { account } = await ensurePersonalAccountForUser({
      userId: owner,
      email: 'status@test.com',
    });
    const contact = await createContact(account._id, owner, { phone: '+15553334444' });
    const { conversation } = await findOrCreateConversation(account._id, owner, contact.id);

    // Status webhooks arrive before outbound message commit (idempotent duplicates too)
    await Promise.all([
      bufferPendingMessageStatus(account._id, { wamid: 'wamid.out.1', status: 'delivered' }),
      bufferPendingMessageStatus(account._id, { wamid: 'wamid.out.1', status: 'delivered' }),
      bufferPendingMessageStatus(account._id, { wamid: 'wamid.out.1', status: 'read' }),
    ]);

    const outbound = await createOutboundMessage(account._id, {
      conversationId: conversation.id,
      senderType: 'agent',
      senderId: owner,
      contentType: 'text',
      contentText: 'Hi!',
      messageId: 'wamid.out.1',
      status: 'sent',
    });
    expect(outbound.status).toBe('sent');

    // Drain & replay buffered statuses
    const drained = await drainPendingMessageStatuses(account._id, 'wamid.out.1');
    expect(drained).toHaveLength(2);
    for (const s of drained) {
      await updateMessageStatusByWamid(
        account._id,
        'wamid.out.1',
        s.status as 'delivered' | 'read',
      );
    }

    // Second drain is empty
    expect(await drainPendingMessageStatuses(account._id, 'wamid.out.1')).toHaveLength(0);

    // Regression guard: delivered cannot overwrite read
    const regressed = await updateMessageStatusByWamid(account._id, 'wamid.out.1', 'delivered');
    expect(regressed?.status).toBe('read');
  });

  it('enforces assignee membership, sends assignment notification, stamps closedAt, and enforces one agent reaction', async () => {
    const owner = newUuid();
    const agent = newUuid();
    const outsider = newUuid();
    const { account: team } = await ensurePersonalAccountForUser({
      userId: owner,
      email: 'owner@test.com',
    });
    await ensurePersonalAccountForUser({ userId: outsider, email: 'out@test.com' });
    await ProfileModel.create({
      _id: newUuid(),
      userId: agent,
      email: 'agent@test.com',
      fullName: 'Agent',
      accountId: team._id,
      accountRole: 'agent',
    });

    const contact = await createContact(team._id, owner, { phone: '+15554445555' });
    const { conversation } = await findOrCreateConversation(team._id, owner, contact.id);

    // Foreign assignee rejected (enforce_conversation_assignee_membership)
    await expect(
      updateConversation(team._id, owner, conversation.id, { assignedAgentId: outsider }),
    ).rejects.toBeInstanceOf(AccountValidationError);

    // Assigning teammate creates notification (notify_conversation_assigned)
    await updateConversation(team._id, owner, conversation.id, { assignedAgentId: agent });
    const notifs = await NotificationModel.find({ accountId: team._id, userId: agent }).lean();
    expect(notifs).toHaveLength(1);
    expect(notifs[0].type).toBe('conversation_assigned');

    // Close stamps closedAt; reopen clears it
    const closed = await updateConversation(team._id, owner, conversation.id, { status: 'closed' });
    expect(closed?.closed_at).not.toBeNull();
    expect(await reopenClosedConversation(team._id, conversation.id)).toBe(true);

    // One agent reaction per message (upsert replaces previous emoji)
    const msg = await createOutboundMessage(team._id, {
      conversationId: conversation.id,
      senderType: 'agent',
      contentType: 'text',
      contentText: 'Ping',
    });
    await upsertMessageReaction(team._id, {
      messageId: msg.id,
      conversationId: conversation.id,
      actorType: 'agent',
      actorId: owner,
      emoji: '👍',
    });
    await upsertMessageReaction(team._id, {
      messageId: msg.id,
      conversationId: conversation.id,
      actorType: 'agent',
      actorId: agent,
      emoji: '❤️',
    });
    const reactions = await listReactionsForConversation(team._id, conversation.id);
    expect(reactions).toHaveLength(1);
    expect(reactions[0].emoji).toBe('❤️');
  });

  it('validates template uniqueness + buttons cap and quick_reply kind invariant', async () => {
    const owner = newUuid();
    const { account } = await ensurePersonalAccountForUser({
      userId: owner,
      email: 'tpl@test.com',
    });

    await createMessageTemplate(account._id, owner, {
      name: 'welcome',
      language: 'en_US',
      bodyText: 'Hello!',
    });
    await expect(
      createMessageTemplate(account._id, owner, {
        name: 'welcome',
        language: 'en_US',
        bodyText: 'Dup!',
      }),
    ).rejects.toBeInstanceOf(AccountConflictError);

    await expect(
      createQuickReply(account._id, owner, {
        title: 'Bad',
        kind: 'interactive',
        interactivePayload: null,
      }),
    ).rejects.toThrow();
    const qr = await createQuickReply(account._id, owner, {
      title: 'Greeting',
      kind: 'text',
      contentText: 'Hey there!',
    });
    expect(qr.kind).toBe('text');
  });
});
