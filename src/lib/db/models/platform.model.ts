import mongoose, { Schema, type Model } from 'mongoose';
import { baseSchemaOptions, uuidIdField } from '../schema-helpers';

export const NOTIFICATION_TYPES = ['conversation_assigned'] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

export const MEDIA_BUCKETS = ['avatars', 'flow-media', 'chat-media'] as const;
export type MediaBucket = (typeof MEDIA_BUCKETS)[number];

export const CLOUDINARY_RESOURCE_TYPES = ['image', 'video', 'raw'] as const;
export type CloudinaryResourceType = (typeof CLOUDINARY_RESOURCE_TYPES)[number];

// --- api_keys ---
export interface IApiKey {
  _id: string;
  accountId: string;
  createdBy: string | null;
  name: string;
  keyPrefix: string;
  keyHash: string;
  scopes: string[];
  lastUsedAt: Date | null;
  expiresAt: Date | null;
  revokedAt: Date | null;
  createdAt: Date;
}

const ApiKeySchema = new Schema<IApiKey>(
  {
    _id: uuidIdField(),
    accountId: { type: String, required: true },
    createdBy: { type: String, default: null },
    name: { type: String, required: true },
    keyPrefix: { type: String, required: true },
    keyHash: { type: String, required: true },
    scopes: { type: [String], required: true, default: [] },
    lastUsedAt: { type: Date, default: null },
    expiresAt: { type: Date, default: null },
    revokedAt: { type: Date, default: null },
  },
  { ...baseSchemaOptions({ createdAt: 'createdAt', updatedAt: false }), collection: 'api_keys' },
);
ApiKeySchema.index({ accountId: 1 }, { name: 'api_keys_account_id_idx' });
ApiKeySchema.index({ keyHash: 1 }, { unique: true, name: 'api_keys_key_hash_key' });

// --- webhook_endpoints ---
export interface IWebhookEndpoint {
  _id: string;
  accountId: string;
  createdBy: string | null;
  url: string;
  secret: string; // AES-256-GCM encrypted
  events: string[];
  isActive: boolean;
  lastDeliveryAt: Date | null;
  failureCount: number;
  createdAt: Date;
}

const WebhookEndpointSchema = new Schema<IWebhookEndpoint>(
  {
    _id: uuidIdField(),
    accountId: { type: String, required: true },
    createdBy: { type: String, default: null },
    url: { type: String, required: true },
    secret: { type: String, required: true },
    events: { type: [String], required: true, default: [] },
    isActive: { type: Boolean, required: true, default: true },
    lastDeliveryAt: { type: Date, default: null },
    failureCount: { type: Number, required: true, default: 0 },
  },
  {
    ...baseSchemaOptions({ createdAt: 'createdAt', updatedAt: false }),
    collection: 'webhook_endpoints',
  },
);
WebhookEndpointSchema.index({ accountId: 1 }, { name: 'webhook_endpoints_account_id_idx' });

// --- notifications ---
export interface INotification {
  _id: string;
  accountId: string;
  userId: string;
  type: NotificationType;
  conversationId: string | null;
  contactId: string | null;
  actorUserId: string | null;
  title: string;
  body: string | null;
  readAt: Date | null;
  createdAt: Date;
}

const NotificationSchema = new Schema<INotification>(
  {
    _id: uuidIdField(),
    accountId: { type: String, required: true },
    userId: { type: String, required: true },
    type: {
      type: String,
      required: true,
      enum: NOTIFICATION_TYPES,
      default: 'conversation_assigned',
    },
    conversationId: { type: String, default: null },
    contactId: { type: String, default: null },
    actorUserId: { type: String, default: null },
    title: { type: String, required: true },
    body: { type: String, default: null },
    readAt: { type: Date, default: null },
  },
  {
    ...baseSchemaOptions({ createdAt: 'createdAt', updatedAt: false }),
    collection: 'notifications',
  },
);
NotificationSchema.index(
  { userId: 1, createdAt: -1 },
  { name: 'idx_notifications_user_created' },
);
NotificationSchema.index(
  { userId: 1 },
  {
    name: 'idx_notifications_user_unread',
    partialFilterExpression: { readAt: null },
  },
);
NotificationSchema.index({ accountId: 1, userId: 1 }, { name: 'idx_notifications_account_user' });

// --- media_assets (logical <bucket>/<path> -> Cloudinary authenticated asset metadata) ---
export interface IMediaAsset {
  _id: string;
  accountId: string;
  bucket: MediaBucket;
  path: string;
  logicalKey: string; // `${bucket}/${path}`
  publicId: string;
  resourceType: CloudinaryResourceType;
  deliveryType: 'authenticated';
  format: string | null;
  mimeType: string;
  bytes: number;
  createdByUserId: string | null;
  createdAt: Date;
}

const MediaAssetSchema = new Schema<IMediaAsset>(
  {
    _id: uuidIdField(),
    accountId: { type: String, required: true },
    bucket: { type: String, required: true, enum: MEDIA_BUCKETS },
    path: { type: String, required: true },
    logicalKey: { type: String, required: true },
    publicId: { type: String, required: true },
    resourceType: { type: String, required: true, enum: CLOUDINARY_RESOURCE_TYPES },
    deliveryType: { type: String, required: true, enum: ['authenticated'], default: 'authenticated' },
    format: { type: String, default: null },
    mimeType: { type: String, required: true },
    bytes: { type: Number, required: true, min: 0 },
    createdByUserId: { type: String, default: null },
  },
  {
    ...baseSchemaOptions({ createdAt: 'createdAt', updatedAt: false }),
    collection: 'media_assets',
  },
);
MediaAssetSchema.index({ logicalKey: 1 }, { unique: true, name: 'media_assets_logical_key_key' });
MediaAssetSchema.index({ accountId: 1, bucket: 1 }, { name: 'idx_media_assets_account_bucket' });

export const ApiKeyModel: Model<IApiKey> =
  (mongoose.models.ApiKey as Model<IApiKey>) || mongoose.model<IApiKey>('ApiKey', ApiKeySchema);

export const WebhookEndpointModel: Model<IWebhookEndpoint> =
  (mongoose.models.WebhookEndpoint as Model<IWebhookEndpoint>) ||
  mongoose.model<IWebhookEndpoint>('WebhookEndpoint', WebhookEndpointSchema);

export const NotificationModel: Model<INotification> =
  (mongoose.models.Notification as Model<INotification>) ||
  mongoose.model<INotification>('Notification', NotificationSchema);

export const MediaAssetModel: Model<IMediaAsset> =
  (mongoose.models.MediaAsset as Model<IMediaAsset>) ||
  mongoose.model<IMediaAsset>('MediaAsset', MediaAssetSchema);
