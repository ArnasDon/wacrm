import mongoose, { Schema, type Model } from 'mongoose';
import { baseSchemaOptions, uuidIdField } from '../schema-helpers';

export const CONVERSATION_STATUSES = ['open', 'pending', 'closed'] as const;
export type ConversationStatus = (typeof CONVERSATION_STATUSES)[number];

export const MESSAGE_SENDER_TYPES = ['customer', 'agent', 'bot'] as const;
export type MessageSenderType = (typeof MESSAGE_SENDER_TYPES)[number];

export const MESSAGE_CONTENT_TYPES = [
  'text',
  'image',
  'document',
  'audio',
  'video',
  'location',
  'template',
  'interactive',
] as const;
export type MessageContentType = (typeof MESSAGE_CONTENT_TYPES)[number];

export const MESSAGE_STATUSES = ['sending', 'sent', 'delivered', 'read', 'failed'] as const;
export type MessageStatus = (typeof MESSAGE_STATUSES)[number];

export const REACTION_ACTOR_TYPES = ['customer', 'agent'] as const;
export type ReactionActorType = (typeof REACTION_ACTOR_TYPES)[number];

export const QUICK_REPLY_KINDS = ['text', 'interactive'] as const;
export type QuickReplyKind = (typeof QUICK_REPLY_KINDS)[number];

// --- conversations ---
export interface IConversation {
  _id: string;
  accountId: string;
  userId: string;
  contactId: string;
  status: ConversationStatus;
  assignedAgentId: string | null;
  lastMessageText: string | null;
  lastMessageAt: Date | null;
  unreadCount: number;
  aiAutoreplyDisabled: boolean;
  aiReplyCount: number;
  aiHandoffSummary: string | null;
  firstInboundAt: Date | null;
  lastInboundAt: Date | null;
  lastReplyAt: Date | null;
  closedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const ConversationSchema = new Schema<IConversation>(
  {
    _id: uuidIdField(),
    accountId: { type: String, required: true },
    userId: { type: String, required: true },
    contactId: { type: String, required: true },
    status: { type: String, required: true, enum: CONVERSATION_STATUSES, default: 'open' },
    assignedAgentId: { type: String, default: null },
    lastMessageText: { type: String, default: null },
    lastMessageAt: { type: Date, default: null },
    unreadCount: { type: Number, required: true, default: 0 },
    aiAutoreplyDisabled: { type: Boolean, required: true, default: false },
    aiReplyCount: { type: Number, required: true, default: 0 },
    aiHandoffSummary: { type: String, default: null },
    firstInboundAt: { type: Date, default: null },
    lastInboundAt: { type: Date, default: null },
    lastReplyAt: { type: Date, default: null },
    closedAt: { type: Date, default: null },
  },
  { ...baseSchemaOptions(true), collection: 'conversations' },
);
ConversationSchema.index({ userId: 1 }, { name: 'idx_conversations_user_id' });
ConversationSchema.index({ contactId: 1 }, { name: 'idx_conversations_contact_id' });
ConversationSchema.index({ accountId: 1 }, { name: 'idx_conversations_account' });
ConversationSchema.index(
  { accountId: 1, contactId: 1 },
  { unique: true, name: 'idx_conversations_account_contact' },
);
ConversationSchema.index({ accountId: 1, createdAt: 1 }, { name: 'idx_conversations_account_created' });
ConversationSchema.index(
  { accountId: 1, closedAt: 1 },
  {
    name: 'idx_conversations_account_closed',
    partialFilterExpression: { closedAt: { $type: 'date' } },
  },
);
ConversationSchema.index(
  { accountId: 1, lastInboundAt: 1 },
  {
    name: 'idx_conversations_account_awaiting',
    partialFilterExpression: {
      status: { $in: ['open', 'pending'] },
      lastInboundAt: { $type: 'date' },
    },
  },
);

// --- messages ---
export interface IMessage {
  _id: string;
  accountId: string;
  conversationId: string;
  senderType: MessageSenderType;
  senderId: string | null;
  contentType: MessageContentType;
  contentText: string | null;
  mediaUrl: string | null;
  mediaType: string | null;
  templateName: string | null;
  messageId: string | null;
  status: MessageStatus;
  replyToMessageId: string | null;
  interactiveReplyId: string | null;
  interactivePayload: Record<string, unknown> | null;
  aiGenerated: boolean;
  errorCode: number | null;
  errorTitle: string | null;
  errorDetails: string | null;
  createdAt: Date;
}

const MessageSchema = new Schema<IMessage>(
  {
    _id: uuidIdField(),
    accountId: { type: String, required: true },
    conversationId: { type: String, required: true },
    senderType: { type: String, required: true, enum: MESSAGE_SENDER_TYPES },
    senderId: { type: String, default: null },
    contentType: { type: String, required: true, enum: MESSAGE_CONTENT_TYPES, default: 'text' },
    contentText: { type: String, default: null },
    mediaUrl: { type: String, default: null },
    mediaType: { type: String, default: null },
    templateName: { type: String, default: null },
    messageId: { type: String, default: null },
    status: { type: String, required: true, enum: MESSAGE_STATUSES, default: 'sent' },
    replyToMessageId: { type: String, default: null },
    interactiveReplyId: { type: String, default: null },
    interactivePayload: { type: Schema.Types.Mixed, default: null },
    aiGenerated: { type: Boolean, required: true, default: false },
    errorCode: { type: Number, default: null },
    errorTitle: { type: String, default: null },
    errorDetails: { type: String, default: null },
  },
  { ...baseSchemaOptions({ createdAt: 'createdAt', updatedAt: false }), collection: 'messages' },
);
MessageSchema.index({ accountId: 1, createdAt: -1 }, { name: 'idx_messages_account_created' });
MessageSchema.index({ conversationId: 1 }, { name: 'idx_messages_conversation' });
MessageSchema.index({ conversationId: 1, createdAt: 1 }, { name: 'idx_messages_conversation_created' });
MessageSchema.index({ messageId: 1 }, { name: 'idx_messages_message_id' });
MessageSchema.index(
  { replyToMessageId: 1 },
  {
    name: 'idx_messages_reply_to',
    partialFilterExpression: { replyToMessageId: { $type: 'string' } },
  },
);
MessageSchema.index(
  { conversationId: 1, messageId: 1 },
  {
    unique: true,
    name: 'idx_messages_conversation_message_id',
    partialFilterExpression: { messageId: { $type: 'string' } },
  },
);

// --- message_reactions ---
export interface IMessageReaction {
  _id: string;
  accountId: string;
  messageId: string;
  conversationId: string;
  actorType: ReactionActorType;
  actorId: string | null;
  emoji: string;
  createdAt: Date;
}

const MessageReactionSchema = new Schema<IMessageReaction>(
  {
    _id: uuidIdField(),
    accountId: { type: String, required: true },
    messageId: { type: String, required: true },
    conversationId: { type: String, required: true },
    actorType: { type: String, required: true, enum: REACTION_ACTOR_TYPES },
    actorId: { type: String, default: null },
    emoji: { type: String, required: true },
  },
  {
    ...baseSchemaOptions({ createdAt: 'createdAt', updatedAt: false }),
    collection: 'message_reactions',
  },
);
MessageReactionSchema.index({ conversationId: 1 }, { name: 'idx_message_reactions_conversation' });
MessageReactionSchema.index({ messageId: 1 }, { name: 'idx_message_reactions_message' });
MessageReactionSchema.index(
  { messageId: 1, actorType: 1, actorId: 1 },
  { unique: true, name: 'message_reactions_message_id_actor_type_actor_id_key' },
);
MessageReactionSchema.index(
  { messageId: 1 },
  {
    unique: true,
    name: 'idx_message_reactions_one_agent_reaction',
    partialFilterExpression: { actorType: 'agent' },
  },
);

// --- quick_replies ---
export interface IQuickReply {
  _id: string;
  accountId: string;
  userId: string;
  title: string;
  kind: QuickReplyKind;
  contentText: string | null;
  interactivePayload: Record<string, unknown> | null;
  createdAt: Date;
  updatedAt: Date;
}

const QuickReplySchema = new Schema<IQuickReply>(
  {
    _id: uuidIdField(),
    accountId: { type: String, required: true },
    userId: { type: String, required: true },
    title: { type: String, required: true },
    kind: { type: String, required: true, enum: QUICK_REPLY_KINDS, default: 'text' },
    contentText: { type: String, default: null },
    interactivePayload: { type: Schema.Types.Mixed, default: null },
  },
  { ...baseSchemaOptions(true), collection: 'quick_replies' },
);
QuickReplySchema.pre('validate', function () {
  if (this.kind === 'text') {
    if (typeof this.contentText !== 'string' || this.contentText.trim().length === 0) {
      this.invalidate('contentText', 'contentText is required when kind is text');
    }
  } else if (this.kind === 'interactive') {
    if (this.interactivePayload === null || this.interactivePayload === undefined) {
      this.invalidate('interactivePayload', 'interactivePayload is required when kind is interactive');
    }
  }
});
QuickReplySchema.index({ accountId: 1 }, { name: 'idx_quick_replies_account' });

export const ConversationModel: Model<IConversation> =
  (mongoose.models.Conversation as Model<IConversation>) ||
  mongoose.model<IConversation>('Conversation', ConversationSchema);

export const MessageModel: Model<IMessage> =
  (mongoose.models.Message as Model<IMessage>) ||
  mongoose.model<IMessage>('Message', MessageSchema);

export const MessageReactionModel: Model<IMessageReaction> =
  (mongoose.models.MessageReaction as Model<IMessageReaction>) ||
  mongoose.model<IMessageReaction>('MessageReaction', MessageReactionSchema);

export const QuickReplyModel: Model<IQuickReply> =
  (mongoose.models.QuickReply as Model<IQuickReply>) ||
  mongoose.model<IQuickReply>('QuickReply', QuickReplySchema);
