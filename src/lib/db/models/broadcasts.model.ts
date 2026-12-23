import mongoose, { Schema, type Model } from 'mongoose';
import { baseSchemaOptions, uuidIdField } from '../schema-helpers';

export const BROADCAST_STATUSES = ['draft', 'scheduled', 'sending', 'sent', 'failed'] as const;
export type BroadcastStatus = (typeof BROADCAST_STATUSES)[number];

export const BROADCAST_RECIPIENT_STATUSES = [
  'pending',
  'sent',
  'delivered',
  'read',
  'replied',
  'failed',
] as const;
export type BroadcastRecipientStatus = (typeof BROADCAST_RECIPIENT_STATUSES)[number];

// --- broadcasts ---
export interface IBroadcast {
  _id: string;
  accountId: string;
  userId: string;
  name: string;
  templateName: string;
  templateLanguage: string;
  templateVariables: unknown;
  audienceFilter: unknown;
  scheduledAt: Date | null;
  status: BroadcastStatus;
  totalRecipients: number;
  sentCount: number;
  deliveredCount: number;
  readCount: number;
  repliedCount: number;
  failedCount: number;
  deliveryLockedAt: Date | null;
  deliveryLeaseUntil: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const BroadcastSchema = new Schema<IBroadcast>(
  {
    _id: uuidIdField(),
    accountId: { type: String, required: true },
    userId: { type: String, required: true },
    name: { type: String, required: true },
    templateName: { type: String, required: true },
    templateLanguage: { type: String, required: true, default: 'en_US' },
    templateVariables: { type: Schema.Types.Mixed, default: null },
    audienceFilter: { type: Schema.Types.Mixed, default: null },
    scheduledAt: { type: Date, default: null },
    status: { type: String, required: true, enum: BROADCAST_STATUSES, default: 'draft' },
    totalRecipients: { type: Number, required: true, default: 0 },
    sentCount: { type: Number, required: true, default: 0 },
    deliveredCount: { type: Number, required: true, default: 0 },
    readCount: { type: Number, required: true, default: 0 },
    repliedCount: { type: Number, required: true, default: 0 },
    failedCount: { type: Number, required: true, default: 0 },
    deliveryLockedAt: { type: Date, default: null },
    deliveryLeaseUntil: { type: Date, default: null },
  },
  { ...baseSchemaOptions(true), collection: 'broadcasts' },
);
BroadcastSchema.index({ accountId: 1 }, { name: 'idx_broadcasts_account' });
BroadcastSchema.index({ accountId: 1, createdAt: -1 }, { name: 'idx_broadcasts_account_created' });

// --- broadcast_recipients ---
export interface IBroadcastRecipient {
  _id: string;
  accountId: string;
  broadcastId: string;
  contactId: string | null;
  status: BroadcastRecipientStatus;
  whatsappMessageId: string | null;
  templateParams: unknown;
  sentAt: Date | null;
  deliveredAt: Date | null;
  readAt: Date | null;
  repliedAt: Date | null;
  errorMessage: string | null;
  createdAt: Date;
}

const BroadcastRecipientSchema = new Schema<IBroadcastRecipient>(
  {
    _id: uuidIdField(),
    accountId: { type: String, required: true },
    broadcastId: { type: String, required: true },
    contactId: { type: String, default: null },
    status: {
      type: String,
      required: true,
      enum: BROADCAST_RECIPIENT_STATUSES,
      default: 'pending',
    },
    whatsappMessageId: { type: String, default: null },
    templateParams: { type: Schema.Types.Mixed, default: null },
    sentAt: { type: Date, default: null },
    deliveredAt: { type: Date, default: null },
    readAt: { type: Date, default: null },
    repliedAt: { type: Date, default: null },
    errorMessage: { type: String, default: null },
  },
  {
    ...baseSchemaOptions({ createdAt: 'createdAt', updatedAt: false }),
    collection: 'broadcast_recipients',
  },
);
BroadcastRecipientSchema.index({ accountId: 1 }, { name: 'idx_broadcast_recipients_account' });
BroadcastRecipientSchema.index({ broadcastId: 1 }, { name: 'idx_broadcast_recipients_broadcast' });
BroadcastRecipientSchema.index(
  { broadcastId: 1, status: 1 },
  { name: 'idx_broadcast_recipients_broadcast_status' },
);
BroadcastRecipientSchema.index(
  { whatsappMessageId: 1 },
  {
    unique: true,
    name: 'idx_broadcast_recipients_wamid',
    partialFilterExpression: { whatsappMessageId: { $type: 'string' } },
  },
);

export const BroadcastModel: Model<IBroadcast> =
  (mongoose.models.Broadcast as Model<IBroadcast>) ||
  mongoose.model<IBroadcast>('Broadcast', BroadcastSchema);

export const BroadcastRecipientModel: Model<IBroadcastRecipient> =
  (mongoose.models.BroadcastRecipient as Model<IBroadcastRecipient>) ||
  mongoose.model<IBroadcastRecipient>('BroadcastRecipient', BroadcastRecipientSchema);
