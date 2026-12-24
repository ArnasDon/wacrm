import { connectDb } from '../mongoose';
import { isMongoDuplicateKeyError, newUuid } from '../schema-helpers';
import { withTransaction } from '../transaction';
import {
  ContactModel,
  ConversationModel,
  MessageModel,
  MessageReactionModel,
  NotificationModel,
  PendingMessageStatusModel,
  ProfileModel,
  QuickReplyModel,
  type ConversationStatus,
  type IConversation,
  type IMessage,
  type IMessageReaction,
  type IPendingMessageStatus,
  type IQuickReply,
  type MessageContentType,
  type MessageSenderType,
  type MessageStatus,
  type QuickReplyKind,
  type ReactionActorType,
} from '../models';
import { AccountNotFoundError, AccountValidationError } from './account-errors';
import { assertAccountId, deleteMessageWithIntegrity } from './integrity';
import { publishRealtimeEvent } from '@/lib/realtime/bus';

export interface ConversationDto {
  id: string;
  account_id: string;
  user_id: string;
  contact_id: string;
  status: ConversationStatus;
  assigned_agent_id: string | null;
  last_message_text: string | null;
  last_message_at: string | null;
  unread_count: number;
  ai_autoreply_disabled: boolean;
  ai_reply_count: number;
  ai_handoff_summary: string | null;
  first_inbound_at: string | null;
  last_inbound_at: string | null;
  last_reply_at: string | null;
  closed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface MessageDto {
  id: string;
  account_id: string;
  conversation_id: string;
  sender_type: MessageSenderType;
  sender_id: string | null;
  content_type: MessageContentType;
  content_text: string | null;
  media_url: string | null;
  media_type: string | null;
  template_name: string | null;
  message_id: string | null;
  status: MessageStatus;
  reply_to_message_id: string | null;
  interactive_reply_id: string | null;
  interactive_payload: Record<string, unknown> | null;
  ai_generated: boolean;
  error_code: number | null;
  error_title: string | null;
  error_details: string | null;
  created_at: string;
}

export interface MessageReactionDto {
  id: string;
  account_id: string;
  message_id: string;
  conversation_id: string;
  actor_type: ReactionActorType;
  actor_id: string | null;
  emoji: string;
  created_at: string;
}

export interface QuickReplyDto {
  id: string;
  account_id: string;
  user_id: string;
  title: string;
  kind: QuickReplyKind;
  content_text: string | null;
  interactive_payload: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
}

export function toConversationDto(doc: IConversation): ConversationDto {
  return {
    id: doc._id,
    account_id: doc.accountId,
    user_id: doc.userId,
    contact_id: doc.contactId,
    status: doc.status,
    assigned_agent_id: doc.assignedAgentId ?? null,
    last_message_text: doc.lastMessageText ?? null,
    last_message_at: doc.lastMessageAt ? doc.lastMessageAt.toISOString() : null,
    unread_count: doc.unreadCount,
    ai_autoreply_disabled: doc.aiAutoreplyDisabled,
    ai_reply_count: doc.aiReplyCount,
    ai_handoff_summary: doc.aiHandoffSummary ?? null,
    first_inbound_at: doc.firstInboundAt ? doc.firstInboundAt.toISOString() : null,
    last_inbound_at: doc.lastInboundAt ? doc.lastInboundAt.toISOString() : null,
    last_reply_at: doc.lastReplyAt ? doc.lastReplyAt.toISOString() : null,
    closed_at: doc.closedAt ? doc.closedAt.toISOString() : null,
    created_at: doc.createdAt.toISOString(),
    updated_at: doc.updatedAt.toISOString(),
  };
}

export function toMessageDto(doc: IMessage): MessageDto {
  return {
    id: doc._id,
    account_id: doc.accountId,
    conversation_id: doc.conversationId,
    sender_type: doc.senderType,
    sender_id: doc.senderId ?? null,
    content_type: doc.contentType,
    content_text: doc.contentText ?? null,
    media_url: doc.mediaUrl ?? null,
    media_type: doc.mediaType ?? null,
    template_name: doc.templateName ?? null,
    message_id: doc.messageId ?? null,
    status: doc.status,
    reply_to_message_id: doc.replyToMessageId ?? null,
    interactive_reply_id: doc.interactiveReplyId ?? null,
    interactive_payload: doc.interactivePayload ?? null,
    ai_generated: doc.aiGenerated,
    error_code: doc.errorCode ?? null,
    error_title: doc.errorTitle ?? null,
    error_details: doc.errorDetails ?? null,
    created_at: doc.createdAt.toISOString(),
  };
}

export function toMessageReactionDto(doc: IMessageReaction): MessageReactionDto {
  return {
    id: doc._id,
    account_id: doc.accountId,
    message_id: doc.messageId,
    conversation_id: doc.conversationId,
    actor_type: doc.actorType,
    actor_id: doc.actorId ?? null,
    emoji: doc.emoji,
    created_at: doc.createdAt.toISOString(),
  };
}

export function toQuickReplyDto(doc: IQuickReply): QuickReplyDto {
  return {
    id: doc._id,
    account_id: doc.accountId,
    user_id: doc.userId,
    title: doc.title,
    kind: doc.kind,
    content_text: doc.contentText ?? null,
    interactive_payload: doc.interactivePayload ?? null,
    created_at: doc.createdAt.toISOString(),
    updated_at: doc.updatedAt.toISOString(),
  };
}

// --- conversations ---
export async function findOrCreateConversation(
  accountId: string,
  userId: string,
  contactId: string,
): Promise<{ conversation: ConversationDto; created: boolean }> {
  assertAccountId(accountId);
  await connectDb();

  const contactExists = await ContactModel.exists({ _id: contactId, accountId });
  if (!contactExists) throw new AccountNotFoundError('Contact not found');

  const existing = await ConversationModel.findOne({ accountId, contactId }).lean();
  if (existing) return { conversation: toConversationDto(existing), created: false };

  try {
    const doc = await ConversationModel.create({
      _id: newUuid(),
      accountId,
      userId,
      contactId,
    });
    return { conversation: toConversationDto(doc), created: true };
  } catch (err) {
    if (isMongoDuplicateKeyError(err)) {
      const winner = await ConversationModel.findOne({ accountId, contactId }).lean();
      if (winner) return { conversation: toConversationDto(winner), created: false };
    }
    throw err;
  }
}

export async function listConversations(
  accountId: string,
  filter: {
    status?: ConversationStatus;
    assignedAgentId?: string | null;
    contactId?: string;
    unreadOnly?: boolean;
    limit?: number;
  } = {},
): Promise<ConversationDto[]> {
  assertAccountId(accountId);
  await connectDb();
  const query: Record<string, unknown> = { accountId };
  if (filter.status) query.status = filter.status;
  if (filter.assignedAgentId !== undefined) query.assignedAgentId = filter.assignedAgentId;
  if (filter.contactId) query.contactId = filter.contactId;
  if (filter.unreadOnly) query.unreadCount = { $gt: 0 };
  const limit = Math.min(Math.max(filter.limit ?? 100, 1), 500);
  const rows = await ConversationModel.find(query)
    .sort({ lastMessageAt: -1, createdAt: -1 })
    .limit(limit)
    .lean();
  return rows.map(toConversationDto);
}

export async function getConversationById(
  accountId: string,
  conversationId: string,
): Promise<ConversationDto | null> {
  assertAccountId(accountId);
  await connectDb();
  const doc = await ConversationModel.findOne({ _id: conversationId, accountId }).lean();
  return doc ? toConversationDto(doc) : null;
}

/**
 * Replaces enforce_conversation_assignee_membership (055),
 * notify_conversation_assigned (027/055), and stamp_conversation_closed_at (059).
 */
export async function updateConversation(
  accountId: string,
  actorUserId: string | null,
  conversationId: string,
  patch: {
    status?: ConversationStatus;
    assignedAgentId?: string | null;
    unreadCount?: number;
    aiAutoreplyDisabled?: boolean;
    aiReplyCount?: number;
    aiHandoffSummary?: string | null;
  },
): Promise<ConversationDto | null> {
  assertAccountId(accountId);
  let createdNotification: {
    id: string;
    userId: string;
    conversationId: string;
    contactId: string;
    actorUserId: string | null;
    body: string | null;
    createdAt: string;
  } | null = null;

  const result = await withTransaction(async (session) => {
    const existing = await ConversationModel.findOne({ _id: conversationId, accountId }).session(
      session,
    );
    if (!existing) return null;

    const set: Record<string, unknown> = {};
    let assigneeChangedTo: string | null = null;

    if (patch.assignedAgentId !== undefined) {
      if (patch.assignedAgentId !== null) {
        const member = await ProfileModel.exists({
          accountId,
          userId: patch.assignedAgentId,
        }).session(session);
        if (!member) {
          throw new AccountValidationError('Assigned agent is not a member of this account');
        }
      }
      set.assignedAgentId = patch.assignedAgentId;
      if (
        patch.assignedAgentId !== null &&
        patch.assignedAgentId !== existing.assignedAgentId
      ) {
        assigneeChangedTo = patch.assignedAgentId;
      }
    }

    if (patch.status !== undefined) {
      set.status = patch.status;
      if (patch.status === 'closed' && existing.status !== 'closed') {
        set.closedAt = new Date();
      } else if (patch.status !== 'closed' && existing.status === 'closed') {
        set.closedAt = null;
      }
    }
    if (patch.unreadCount !== undefined) set.unreadCount = Math.max(0, patch.unreadCount);
    if (patch.aiAutoreplyDisabled !== undefined) {
      set.aiAutoreplyDisabled = patch.aiAutoreplyDisabled;
    }
    if (patch.aiReplyCount !== undefined) {
      set.aiReplyCount = Math.max(0, patch.aiReplyCount);
    }
    if (patch.aiHandoffSummary !== undefined) set.aiHandoffSummary = patch.aiHandoffSummary;

    const updated = await ConversationModel.findOneAndUpdate(
      { _id: conversationId, accountId },
      { $set: set },
      { session, returnDocument: 'after', runValidators: true },
    ).lean();

    if (updated && assigneeChangedTo && assigneeChangedTo !== actorUserId) {
      const notifId = newUuid();
      const [created] = await NotificationModel.create(
        [
          {
            _id: notifId,
            accountId,
            userId: assigneeChangedTo,
            type: 'conversation_assigned',
            conversationId,
            contactId: existing.contactId,
            actorUserId,
            title: 'Conversation assigned to you',
            body: existing.lastMessageText ?? null,
          },
        ],
        { session },
      );
      createdNotification = {
        id: notifId,
        userId: assigneeChangedTo,
        conversationId,
        contactId: existing.contactId,
        actorUserId,
        body: existing.lastMessageText ?? null,
        createdAt: created.createdAt.toISOString(),
      };
    }

    return updated ? toConversationDto(updated) : null;
  });

  // Publish strictly AFTER transaction commit.
  if (result) {
    publishRealtimeEvent({
      accountId,
      table: 'conversations',
      eventType: 'UPDATE',
      new: result as unknown as Record<string, unknown>,
    });
    if (createdNotification) {
      const n = createdNotification as {
        id: string;
        userId: string;
        conversationId: string;
        contactId: string;
        actorUserId: string | null;
        body: string | null;
        createdAt: string;
      };
      publishRealtimeEvent({
        accountId,
        userId: n.userId,
        table: 'notifications',
        eventType: 'INSERT',
        new: {
          id: n.id,
          account_id: accountId,
          user_id: n.userId,
          type: 'conversation_assigned',
          conversation_id: n.conversationId,
          contact_id: n.contactId,
          actor_user_id: n.actorUserId,
          title: 'Conversation assigned to you',
          body: n.body,
          read_at: null,
          created_at: n.createdAt,
        },
      });
    }
  }

  return result;
}

/**
 * Replaces public.bump_conversation_on_inbound RPC (migration 037).
 * Single atomic update — concurrent inbound messages NEVER lose unread_count increments.
 */
export async function bumpConversationOnInbound(
  accountId: string,
  conversationId: string,
  lastMessageText: string,
  at: Date = new Date(),
): Promise<ConversationDto | null> {
  assertAccountId(accountId);
  await connectDb();

  const updated = await ConversationModel.findOneAndUpdate(
    { _id: conversationId, accountId },
    [
      {
        $set: {
          unreadCount: { $add: ['$unreadCount', 1] },
          lastMessageText,
          lastMessageAt: at,
          lastInboundAt: at,
          firstInboundAt: { $ifNull: ['$firstInboundAt', at] },
        },
      },
    ],
    { returnDocument: 'after', updatePipeline: true },
  ).lean();

  return updated ? toConversationDto(updated) : null;
}

export async function reopenClosedConversation(
  accountId: string,
  conversationId: string,
): Promise<boolean> {
  assertAccountId(accountId);
  await connectDb();
  const res = await ConversationModel.updateOne(
    { _id: conversationId, accountId, status: 'closed' },
    { $set: { status: 'open', closedAt: null } },
  );
  return res.modifiedCount === 1;
}

export async function claimFirstInboundAt(
  accountId: string,
  conversationId: string,
  at: Date,
): Promise<boolean> {
  assertAccountId(accountId);
  await connectDb();
  const res = await ConversationModel.updateOne(
    { _id: conversationId, accountId, firstInboundAt: null },
    { $set: { firstInboundAt: at } },
  );
  return res.modifiedCount === 1;
}

export async function listOlderMessages(
  accountId: string,
  conversationId: string,
  beforeCreatedAt: Date,
  beforeId: string,
  limit = 50,
): Promise<MessageDto[]> {
  assertAccountId(accountId);
  await connectDb();
  const capped = Math.min(Math.max(limit, 1), 200);
  const rows = await MessageModel.find({
    accountId,
    conversationId,
    $or: [
      { createdAt: { $lt: beforeCreatedAt } },
      { createdAt: beforeCreatedAt, _id: { $lt: beforeId } },
    ],
  })
    .sort({ createdAt: -1, _id: -1 })
    .limit(capped)
    .lean();
  return rows.map(toMessageDto);
}

// --- messages ---
export async function listMessages(
  accountId: string,
  conversationId: string,
  opts: { limit?: number; before?: Date } = {},
): Promise<MessageDto[]> {
  assertAccountId(accountId);
  await connectDb();
  const query: Record<string, unknown> = { accountId, conversationId };
  if (opts.before) query.createdAt = { $lt: opts.before };
  const limit = Math.min(Math.max(opts.limit ?? 100, 1), 500);
  const rows = await MessageModel.find(query)
    .sort({ createdAt: -1 })
    .limit(limit)
    .lean();
  return rows.reverse().map(toMessageDto);
}

/**
 * Idempotent inbound message insert — deduplicates repeated webhook deliveries via unique
 * `(conversationId, messageId)` index.
 */
export async function insertInboundMessageIdempotent(
  accountId: string,
  input: {
    conversationId: string;
    senderId?: string | null;
    contentType: MessageContentType;
    contentText?: string | null;
    mediaUrl?: string | null;
    mediaType?: string | null;
    messageId: string;
    replyToMessageId?: string | null;
    interactiveReplyId?: string | null;
    interactivePayload?: Record<string, unknown> | null;
    errorCode?: number | null;
    errorTitle?: string | null;
    errorDetails?: string | null;
    createdAt?: Date;
  },
): Promise<{ message: MessageDto; created: boolean }> {
  assertAccountId(accountId);
  await connectDb();

  try {
    const doc = await MessageModel.create({
      _id: newUuid(),
      accountId,
      conversationId: input.conversationId,
      senderType: 'customer',
      senderId: input.senderId ?? null,
      contentType: input.contentType,
      contentText: input.contentText ?? null,
      mediaUrl: input.mediaUrl ?? null,
      mediaType: input.mediaType ?? null,
      messageId: input.messageId,
      status: 'delivered',
      replyToMessageId: input.replyToMessageId ?? null,
      interactiveReplyId: input.interactiveReplyId ?? null,
      interactivePayload: input.interactivePayload ?? null,
      errorCode: input.errorCode ?? null,
      errorTitle: input.errorTitle ?? null,
      errorDetails: input.errorDetails ?? null,
      ...(input.createdAt ? { createdAt: input.createdAt } : {}),
    });
    return { message: toMessageDto(doc), created: true };
  } catch (err) {
    if (isMongoDuplicateKeyError(err)) {
      const existing = await MessageModel.findOne({
        accountId,
        conversationId: input.conversationId,
        messageId: input.messageId,
      }).lean();
      if (existing) return { message: toMessageDto(existing), created: false };
    }
    throw err;
  }
}

/**
 * Creates an outbound message and updates conversation `lastReplyAt` / `lastMessage*`
 * (replaces track_conversation_message_times trigger from migration 059).
 */
export async function createOutboundMessage(
  accountId: string,
  input: {
    conversationId: string;
    senderType: 'agent' | 'bot';
    senderId?: string | null;
    contentType: MessageContentType;
    contentText?: string | null;
    lastMessagePreview?: string | null;
    mediaUrl?: string | null;
    mediaType?: string | null;
    templateName?: string | null;
    messageId?: string | null;
    status?: MessageStatus;
    replyToMessageId?: string | null;
    interactivePayload?: Record<string, unknown> | null;
    aiGenerated?: boolean;
  },
): Promise<MessageDto> {
  assertAccountId(accountId);
  const message = await withTransaction(async (session) => {
    const now = new Date();
    const status: MessageStatus = input.status ?? 'sent';
    const [doc] = await MessageModel.create(
      [
        {
          _id: newUuid(),
          accountId,
          conversationId: input.conversationId,
          senderType: input.senderType,
          senderId: input.senderId ?? null,
          contentType: input.contentType,
          contentText: input.contentText ?? null,
          mediaUrl: input.mediaUrl ?? null,
          mediaType: input.mediaType ?? null,
          templateName: input.templateName ?? null,
          messageId: input.messageId ?? null,
          status,
          replyToMessageId: input.replyToMessageId ?? null,
          interactivePayload: input.interactivePayload ?? null,
          aiGenerated: input.aiGenerated ?? false,
        },
      ],
      { session },
    );

    const convSet: Record<string, unknown> = {
      lastMessageText: input.lastMessagePreview ?? input.contentText ?? `[${input.contentType}]`,
      lastMessageAt: now,
    };
    if ((input.senderType === 'agent' || input.aiGenerated) && status !== 'failed') {
      convSet.lastReplyAt = now;
    }
    await ConversationModel.updateOne(
      { _id: input.conversationId, accountId },
      { $set: convSet },
      { session },
    );

    return toMessageDto(doc);
  });

  // Publish strictly after commit.
  publishRealtimeEvent({
    accountId,
    table: 'messages',
    eventType: 'INSERT',
    new: message as unknown as Record<string, unknown>,
  });
  return message;
}

const STATUS_RANK: Record<MessageStatus, number> = {
  sending: 0,
  sent: 1,
  delivered: 2,
  read: 3,
  failed: 4,
};

export async function updateMessageStatusByWamid(
  accountId: string,
  wamid: string,
  status: MessageStatus,
  error?: { code?: number | null; title?: string | null; details?: string | null },
): Promise<MessageDto | null> {
  assertAccountId(accountId);
  await connectDb();

  const existing = await MessageModel.findOne({ accountId, messageId: wamid }).lean();
  if (!existing) return null;

  // Monotonic progression guard (never regress read -> delivered or delivered -> sent).
  if (
    existing.status !== 'failed' &&
    status !== 'failed' &&
    STATUS_RANK[status] < STATUS_RANK[existing.status]
  ) {
    return toMessageDto(existing);
  }

  const set: Record<string, unknown> = { status };
  if (status === 'failed' && error) {
    set.errorCode = error.code ?? null;
    set.errorTitle = error.title ?? null;
    set.errorDetails = error.details ?? null;
  }
  const updated = await MessageModel.findOneAndUpdate(
    { _id: existing._id, accountId },
    { $set: set },
    { returnDocument: 'after' },
  ).lean();
  return updated ? toMessageDto(updated) : null;
}

export async function getMessageById(
  accountId: string,
  messageId: string,
): Promise<MessageDto | null> {
  assertAccountId(accountId);
  await connectDb();
  const doc = await MessageModel.findOne({ _id: messageId, accountId }).lean();
  return doc ? toMessageDto(doc) : null;
}

export async function getMessageByWamid(
  accountId: string,
  wamid: string,
): Promise<MessageDto | null> {
  assertAccountId(accountId);
  await connectDb();
  const doc = await MessageModel.findOne({ accountId, messageId: wamid }).lean();
  return doc ? toMessageDto(doc) : null;
}

export async function deleteMessage(accountId: string, messageId: string): Promise<boolean> {
  assertAccountId(accountId);
  await connectDb();
  return deleteMessageWithIntegrity(accountId, messageId);
}

// --- pending_message_statuses (internal buffer & replay) ---
export async function bufferPendingMessageStatus(
  accountId: string,
  input: {
    wamid: string;
    status: string;
    errorCode?: number | null;
    errorTitle?: string | null;
    errorDetails?: string | null;
    statusAt?: Date | null;
  },
): Promise<void> {
  assertAccountId(accountId);
  await connectDb();
  try {
    await PendingMessageStatusModel.updateOne(
      { accountId, wamid: input.wamid, status: input.status },
      {
        $setOnInsert: {
          _id: newUuid(),
          accountId,
          wamid: input.wamid,
          status: input.status,
          errorCode: input.errorCode ?? null,
          errorTitle: input.errorTitle ?? null,
          errorDetails: input.errorDetails ?? null,
          statusAt: input.statusAt ?? null,
        },
      },
      { upsert: true },
    );
  } catch (err) {
    // Idempotent duplicate under concurrent webhook delivery.
    if (!isMongoDuplicateKeyError(err)) throw err;
  }
}

export async function drainPendingMessageStatuses(
  accountId: string,
  wamid: string,
): Promise<IPendingMessageStatus[]> {
  assertAccountId(accountId);
  return withTransaction(async (session) => {
    const rows = await PendingMessageStatusModel.find({ accountId, wamid })
      .sort({ statusAt: 1, createdAt: 1 })
      .session(session)
      .lean();
    if (rows.length > 0) {
      await PendingMessageStatusModel.deleteMany(
        { _id: { $in: rows.map((r) => r._id) }, accountId },
        { session },
      );
    }
    return rows;
  });
}

export async function replayPendingStatusesForWamid(
  accountId: string,
  wamid: string,
): Promise<number> {
  const buffered = await drainPendingMessageStatuses(accountId, wamid);
  for (const row of buffered) {
    if (
      row.status === 'sending' ||
      row.status === 'sent' ||
      row.status === 'delivered' ||
      row.status === 'read' ||
      row.status === 'failed'
    ) {
      await updateMessageStatusByWamid(
        accountId,
        wamid,
        row.status,
        row.status === 'failed'
          ? {
              code: row.errorCode ?? null,
              title: row.errorTitle ?? null,
              details: row.errorDetails ?? null,
            }
          : undefined,
      );
    }
  }
  return buffered.length;
}

// --- message_reactions ---
export async function listReactionsForConversation(
  accountId: string,
  conversationId: string,
): Promise<MessageReactionDto[]> {
  assertAccountId(accountId);
  await connectDb();
  const rows = await MessageReactionModel.find({ accountId, conversationId }).lean();
  return rows.map(toMessageReactionDto);
}

export async function upsertMessageReaction(
  accountId: string,
  input: {
    messageId: string;
    conversationId: string;
    actorType: ReactionActorType;
    actorId: string | null;
    emoji: string;
  },
): Promise<MessageReactionDto> {
  assertAccountId(accountId);
  await connectDb();

  // One agent reaction per message (migration 054 partial unique index).
  const filter =
    input.actorType === 'agent'
      ? { accountId, messageId: input.messageId, actorType: 'agent' as const }
      : {
          accountId,
          messageId: input.messageId,
          actorType: 'customer' as const,
          actorId: input.actorId,
        };

  const doc = await MessageReactionModel.findOneAndUpdate(
    filter,
    {
      $set: { emoji: input.emoji, actorId: input.actorId },
      $setOnInsert: {
        _id: newUuid(),
        accountId,
        messageId: input.messageId,
        conversationId: input.conversationId,
        actorType: input.actorType,
      },
    },
    { upsert: true, returnDocument: 'after', runValidators: true },
  ).lean();

  return toMessageReactionDto(doc!);
}

export async function removeMessageReaction(
  accountId: string,
  messageId: string,
  actorType: ReactionActorType,
  actorId: string | null,
): Promise<boolean> {
  assertAccountId(accountId);
  await connectDb();
  const filter =
    actorType === 'agent'
      ? { accountId, messageId, actorType: 'agent' as const }
      : { accountId, messageId, actorType: 'customer' as const, actorId };
  const res = await MessageReactionModel.deleteOne(filter);
  return res.deletedCount === 1;
}

// --- quick_replies ---
export async function listQuickReplies(accountId: string): Promise<QuickReplyDto[]> {
  assertAccountId(accountId);
  await connectDb();
  const rows = await QuickReplyModel.find({ accountId }).sort({ createdAt: -1 }).lean();
  return rows.map(toQuickReplyDto);
}

export async function getQuickReplyById(
  accountId: string,
  id: string,
): Promise<QuickReplyDto | null> {
  assertAccountId(accountId);
  await connectDb();
  const doc = await QuickReplyModel.findOne({ _id: id, accountId }).lean();
  return doc ? toQuickReplyDto(doc) : null;
}

export async function createQuickReply(
  accountId: string,
  userId: string,
  input: {
    title: string;
    kind: QuickReplyKind;
    contentText?: string | null;
    interactivePayload?: Record<string, unknown> | null;
  },
): Promise<QuickReplyDto> {
  assertAccountId(accountId);
  await connectDb();
  const doc = await QuickReplyModel.create({
    _id: newUuid(),
    accountId,
    userId,
    title: input.title,
    kind: input.kind,
    contentText: input.contentText ?? null,
    interactivePayload: input.interactivePayload ?? null,
  });
  return toQuickReplyDto(doc);
}

export async function updateQuickReply(
  accountId: string,
  id: string,
  patch: Partial<{
    title: string;
    kind: QuickReplyKind;
    contentText: string | null;
    interactivePayload: Record<string, unknown> | null;
  }>,
): Promise<QuickReplyDto | null> {
  assertAccountId(accountId);
  await connectDb();
  const updated = await QuickReplyModel.findOneAndUpdate(
    { _id: id, accountId },
    { $set: patch },
    { returnDocument: 'after', runValidators: true },
  ).lean();
  return updated ? toQuickReplyDto(updated) : null;
}

export async function deleteQuickReply(accountId: string, id: string): Promise<boolean> {
  assertAccountId(accountId);
  await connectDb();
  const res = await QuickReplyModel.deleteOne({ _id: id, accountId });
  return res.deletedCount === 1;
}
