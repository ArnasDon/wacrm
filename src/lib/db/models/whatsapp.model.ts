import mongoose, { Schema, type Model } from 'mongoose';
import { baseSchemaOptions, uuidIdField } from '../schema-helpers';

export const WHATSAPP_STATUSES = ['connected', 'disconnected'] as const;
export type WhatsappStatus = (typeof WHATSAPP_STATUSES)[number];

export const TEMPLATE_CATEGORIES = ['Marketing', 'Utility', 'Authentication'] as const;
export type TemplateCategory = (typeof TEMPLATE_CATEGORIES)[number];

export const TEMPLATE_HEADER_TYPES = ['text', 'image', 'video', 'document'] as const;
export type TemplateHeaderType = (typeof TEMPLATE_HEADER_TYPES)[number];

export const TEMPLATE_STATUSES = [
  'DRAFT',
  'PENDING',
  'APPROVED',
  'REJECTED',
  'PAUSED',
  'DISABLED',
  'IN_APPEAL',
  'PENDING_DELETION',
] as const;
export type TemplateStatus = (typeof TEMPLATE_STATUSES)[number];

export const TEMPLATE_QUALITY_SCORES = ['GREEN', 'YELLOW', 'RED'] as const;
export type TemplateQualityScore = (typeof TEMPLATE_QUALITY_SCORES)[number];

// --- whatsapp_config ---
export interface IWhatsappConfig {
  _id: string;
  accountId: string;
  userId: string;
  phoneNumberId: string;
  wabaId: string | null;
  accessToken: string; // AES-256-GCM encrypted
  verifyToken: string | null; // AES-256-GCM encrypted
  status: WhatsappStatus;
  connectedAt: Date | null;
  registeredAt: Date | null;
  subscribedAppsAt: Date | null;
  lastRegistrationError: string | null;
  mirrorInboundMedia: boolean;
  appSecretBinding: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const WhatsappConfigSchema = new Schema<IWhatsappConfig>(
  {
    _id: uuidIdField(),
    accountId: { type: String, required: true },
    userId: { type: String, required: true },
    phoneNumberId: { type: String, required: true },
    wabaId: { type: String, default: null },
    accessToken: { type: String, required: true },
    verifyToken: { type: String, default: null },
    status: { type: String, required: true, enum: WHATSAPP_STATUSES, default: 'disconnected' },
    connectedAt: { type: Date, default: null },
    registeredAt: { type: Date, default: null },
    subscribedAppsAt: { type: Date, default: null },
    lastRegistrationError: { type: String, default: null },
    mirrorInboundMedia: { type: Boolean, required: true, default: true },
    appSecretBinding: { type: String, default: null },
  },
  { ...baseSchemaOptions(true), collection: 'whatsapp_configs' },
);
WhatsappConfigSchema.index({ accountId: 1 }, { unique: true, name: 'whatsapp_config_account_id_key' });
WhatsappConfigSchema.index({ phoneNumberId: 1 }, { unique: true, name: 'whatsapp_config_phone_number_id_key' });
WhatsappConfigSchema.index(
  { registeredAt: 1 },
  {
    name: 'idx_whatsapp_config_registered_at',
    partialFilterExpression: { registeredAt: null },
  },
);

// --- message_templates ---
export interface IMessageTemplate {
  _id: string;
  accountId: string;
  userId: string;
  name: string;
  category: TemplateCategory;
  language: string;
  headerType: TemplateHeaderType | null;
  headerContent: string | null;
  headerHandle: string | null;
  headerMediaUrl: string | null;
  bodyText: string;
  footerText: string | null;
  buttons: unknown[] | null;
  sampleValues: unknown;
  status: TemplateStatus;
  metaTemplateId: string | null;
  rejectionReason: string | null;
  qualityScore: TemplateQualityScore | null;
  submissionError: string | null;
  lastSubmittedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const MessageTemplateSchema = new Schema<IMessageTemplate>(
  {
    _id: uuidIdField(),
    accountId: { type: String, required: true },
    userId: { type: String, required: true },
    name: { type: String, required: true },
    category: { type: String, required: true, enum: TEMPLATE_CATEGORIES, default: 'Marketing' },
    language: { type: String, default: 'en_US' },
    headerType: { type: String, enum: [...TEMPLATE_HEADER_TYPES, null], default: null },
    headerContent: { type: String, default: null },
    headerHandle: { type: String, default: null },
    headerMediaUrl: { type: String, default: null },
    bodyText: { type: String, required: true },
    footerText: { type: String, default: null },
    buttons: {
      type: Schema.Types.Mixed,
      default: null,
      validate: {
        validator: (v: unknown) => v === null || v === undefined || (Array.isArray(v) && v.length <= 10),
        message: 'buttons must be null or an array of at most 10 items',
      },
    },
    sampleValues: { type: Schema.Types.Mixed, default: null },
    status: { type: String, required: true, enum: TEMPLATE_STATUSES, default: 'DRAFT' },
    metaTemplateId: { type: String, default: null },
    rejectionReason: { type: String, default: null },
    qualityScore: { type: String, enum: [...TEMPLATE_QUALITY_SCORES, null], default: null },
    submissionError: { type: String, default: null },
    lastSubmittedAt: { type: Date, default: null },
  },
  { ...baseSchemaOptions(true), collection: 'message_templates' },
);
MessageTemplateSchema.index({ accountId: 1 }, { name: 'idx_message_templates_account' });
MessageTemplateSchema.index(
  { accountId: 1, name: 1, language: 1 },
  { unique: true, name: 'message_templates_account_name_language_key' },
);
MessageTemplateSchema.index(
  { metaTemplateId: 1 },
  {
    name: 'idx_message_templates_meta_template_id',
    partialFilterExpression: { metaTemplateId: { $type: 'string' } },
  },
);

// --- pending_message_statuses ---
export interface IPendingMessageStatus {
  _id: string;
  accountId: string;
  wamid: string;
  status: string;
  errorCode: number | null;
  errorTitle: string | null;
  errorDetails: string | null;
  statusAt: Date | null;
  createdAt: Date;
}

const PendingMessageStatusSchema = new Schema<IPendingMessageStatus>(
  {
    _id: uuidIdField(),
    accountId: { type: String, required: true },
    wamid: { type: String, required: true },
    status: { type: String, required: true },
    errorCode: { type: Number, default: null },
    errorTitle: { type: String, default: null },
    errorDetails: { type: String, default: null },
    statusAt: { type: Date, default: null },
  },
  {
    ...baseSchemaOptions({ createdAt: 'createdAt', updatedAt: false }),
    collection: 'pending_message_statuses',
  },
);
PendingMessageStatusSchema.index(
  { accountId: 1, wamid: 1, status: 1 },
  { unique: true, name: 'pending_message_statuses_account_wamid_status_key' },
);
PendingMessageStatusSchema.index({ createdAt: 1 }, { name: 'idx_pending_message_statuses_created_at' });

export const WhatsappConfigModel: Model<IWhatsappConfig> =
  (mongoose.models.WhatsappConfig as Model<IWhatsappConfig>) ||
  mongoose.model<IWhatsappConfig>('WhatsappConfig', WhatsappConfigSchema);

export const MessageTemplateModel: Model<IMessageTemplate> =
  (mongoose.models.MessageTemplate as Model<IMessageTemplate>) ||
  mongoose.model<IMessageTemplate>('MessageTemplate', MessageTemplateSchema);

export const PendingMessageStatusModel: Model<IPendingMessageStatus> =
  (mongoose.models.PendingMessageStatus as Model<IPendingMessageStatus>) ||
  mongoose.model<IPendingMessageStatus>('PendingMessageStatus', PendingMessageStatusSchema);
