import { connectDb, mongoose } from '../mongoose';
import { newUuid } from '../schema-helpers';
import {
  AccountModel,
  AiConfigModel,
  ApiKeyModel,
  ContactModel,
  MediaAssetModel,
  MemberPresenceModel,
  NotificationModel,
  ProfileModel,
  WebhookEndpointModel,
  WhatsappConfigModel,
  type CloudinaryResourceType,
  type IMediaAsset,
  type MediaBucket,
  type PresenceStatus,
} from '../models';
import { assertAccountId } from './integrity';

// --- health probe (named exception to Invariant #3: server liveness ping) ---
export async function probeMongoDatabase(timeoutMs = 2000): Promise<'ok' | 'unreachable'> {
  try {
    await connectDb();
    const db = mongoose.connection.db;
    if (!db) return 'unreachable';
    await db.command({ ping: 1 }, { timeoutMS: timeoutMs });
    return 'ok';
  } catch {
    return 'unreachable';
  }
}

// --- notifications (per-user RLS parity: accountId + userId; update allows readAt only) ---
export interface NotificationDto {
  id: string;
  account_id: string;
  user_id: string;
  type: string;
  conversation_id: string | null;
  contact_id: string | null;
  actor_user_id: string | null;
  title: string;
  body: string | null;
  read_at: string | null;
  created_at: string;
}

export async function listUserNotifications(
  accountId: string,
  userId: string,
  limit = 50,
): Promise<NotificationDto[]> {
  assertAccountId(accountId);
  await connectDb();
  const rows = await NotificationModel.find({ accountId, userId })
    .sort({ createdAt: -1 })
    .limit(Math.min(Math.max(limit, 1), 200))
    .lean();

  return rows.map((n) => ({
    id: n._id,
    account_id: n.accountId,
    user_id: n.userId,
    type: n.type,
    conversation_id: n.conversationId ?? null,
    contact_id: n.contactId ?? null,
    actor_user_id: n.actorUserId ?? null,
    title: n.title,
    body: n.body ?? null,
    read_at: n.readAt ? n.readAt.toISOString() : null,
    created_at: n.createdAt.toISOString(),
  }));
}

export async function countUnreadUserNotifications(
  accountId: string,
  userId: string,
): Promise<number> {
  assertAccountId(accountId);
  await connectDb();
  return NotificationModel.countDocuments({ accountId, userId, readAt: null });
}

export async function listNotificationReferenceNames(
  accountId: string,
  notifications: NotificationDto[],
): Promise<{ actorNames: Record<string, string>; contactNames: Record<string, string> }> {
  assertAccountId(accountId);
  await connectDb();
  const actorIds = [...new Set(notifications.flatMap((n) => (n.actor_user_id ? [n.actor_user_id] : [])))];
  const contactIds = [...new Set(notifications.flatMap((n) => (n.contact_id ? [n.contact_id] : [])))];
  const [actors, contacts] = await Promise.all([
    actorIds.length
      ? ProfileModel.find({ accountId, userId: { $in: actorIds } })
          .select({ userId: 1, fullName: 1 })
          .lean()
      : Promise.resolve([]),
    contactIds.length
      ? ContactModel.find({ accountId, _id: { $in: contactIds } })
          .select({ _id: 1, name: 1, phone: 1 })
          .lean()
      : Promise.resolve([]),
  ]);
  return {
    actorNames: Object.fromEntries(actors.map((a) => [a.userId, a.fullName?.trim() || ''])),
    contactNames: Object.fromEntries(
      contacts.map((c) => [c._id, c.name?.trim() || c.phone || '']),
    ),
  };
}

/** Per-user allow-list update matching GRANT UPDATE (read_at) ON notifications (migration 064). */
export async function markNotificationRead(
  accountId: string,
  userId: string,
  notificationId: string,
  readAt: Date | null = new Date(),
): Promise<boolean> {
  assertAccountId(accountId);
  await connectDb();
  const res = await NotificationModel.updateOne(
    { _id: notificationId, accountId, userId },
    { $set: { readAt } },
  );
  return res.matchedCount === 1;
}

export async function markAllNotificationsRead(
  accountId: string,
  userId: string,
): Promise<number> {
  assertAccountId(accountId);
  await connectDb();
  const res = await NotificationModel.updateMany(
    { accountId, userId, readAt: null },
    { $set: { readAt: new Date() } },
  );
  return res.modifiedCount;
}

// --- member_presence ---
export async function touchPresence(
  accountId: string,
  userId: string,
  status: PresenceStatus = 'online',
): Promise<{ user_id: string; account_id: string; status: PresenceStatus; last_seen_at: string }> {
  assertAccountId(accountId);
  await connectDb();
  const now = new Date();
  const doc = await MemberPresenceModel.findOneAndUpdate(
    { _id: userId },
    {
      $set: { accountId, userId, status, lastSeenAt: now },
    },
    { upsert: true, returnDocument: 'after', runValidators: true },
  ).lean();
  return {
    user_id: doc!.userId,
    account_id: doc!.accountId,
    status: doc!.status,
    last_seen_at: doc!.lastSeenAt.toISOString(),
  };
}

export async function listAccountPresence(accountId: string) {
  assertAccountId(accountId);
  await connectDb();
  const rows = await MemberPresenceModel.find({ accountId }).lean();
  return rows.map((r) => ({
    user_id: r.userId,
    account_id: r.accountId,
    status: r.status,
    last_seen_at: r.lastSeenAt.toISOString(),
  }));
}

// --- api_keys ---
export interface ApiKeyDto {
  id: string;
  account_id: string;
  created_by: string | null;
  name: string;
  key_prefix: string;
  scopes: string[];
  last_used_at: string | null;
  expires_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

export async function createApiKey(
  accountId: string,
  createdBy: string,
  input: { name: string; keyPrefix: string; keyHash: string; scopes: string[]; expiresAt?: Date | null },
): Promise<ApiKeyDto> {
  assertAccountId(accountId);
  await connectDb();
  const doc = await ApiKeyModel.create({
    _id: newUuid(),
    accountId,
    createdBy,
    name: input.name,
    keyPrefix: input.keyPrefix,
    keyHash: input.keyHash,
    scopes: input.scopes,
    expiresAt: input.expiresAt ?? null,
  });
  return {
    id: doc._id,
    account_id: doc.accountId,
    created_by: doc.createdBy ?? null,
    name: doc.name,
    key_prefix: doc.keyPrefix,
    scopes: doc.scopes,
    last_used_at: null,
    expires_at: doc.expiresAt ? doc.expiresAt.toISOString() : null,
    revoked_at: null,
    created_at: doc.createdAt.toISOString(),
  };
}

export async function listApiKeys(accountId: string): Promise<ApiKeyDto[]> {
  assertAccountId(accountId);
  await connectDb();
  const rows = await ApiKeyModel.find({ accountId }).sort({ createdAt: -1 }).lean();
  return rows.map((doc) => ({
    id: doc._id,
    account_id: doc.accountId,
    created_by: doc.createdBy ?? null,
    name: doc.name,
    key_prefix: doc.keyPrefix,
    scopes: doc.scopes,
    last_used_at: doc.lastUsedAt ? doc.lastUsedAt.toISOString() : null,
    expires_at: doc.expiresAt ? doc.expiresAt.toISOString() : null,
    revoked_at: doc.revokedAt ? doc.revokedAt.toISOString() : null,
    created_at: doc.createdAt.toISOString(),
  }));
}

export async function getAccountNameById(accountId: string): Promise<string | null> {
  assertAccountId(accountId);
  await connectDb();
  const doc = await AccountModel.findOne({ _id: accountId }).select('name').lean();
  return doc?.name ?? null;
}

export async function revokeApiKey(accountId: string, keyId: string): Promise<boolean> {
  assertAccountId(accountId);
  await connectDb();
  const res = await ApiKeyModel.updateOne(
    { _id: keyId, accountId, revokedAt: null },
    { $set: { revokedAt: new Date() } },
  );
  return res.modifiedCount === 1;
}

/**
 * Named exception to Invariant #3: public API bearer-key lookup by SHA-256 hash
 * before accountId is established.
 */
export async function findActiveApiKeyByHash(
  keyHash: string,
  now: Date = new Date(),
): Promise<{ id: string; account_id: string; scopes: string[]; created_by: string | null } | null> {
  await connectDb();
  const doc = await ApiKeyModel.findOne({
    keyHash,
    revokedAt: null,
    $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }],
  })
    .select('_id accountId scopes createdBy')
    .lean();
  if (!doc) return null;
  return {
    id: doc._id,
    account_id: doc.accountId,
    scopes: doc.scopes,
    created_by: doc.createdBy ?? null,
  };
}

/**
 * Resolve the audit user_id for API/webhook-created rows: WhatsApp config owner,
 * falling back to the account owner when WhatsApp is not connected yet.
 */
export async function resolveAccountAuditUserId(accountId: string): Promise<string | null> {
  assertAccountId(accountId);
  await connectDb();
  const config = await WhatsappConfigModel.findOne({ accountId }).select('userId').lean();
  if (config?.userId) return config.userId;
  const account = await AccountModel.findOne({ _id: accountId }).select('ownerUserId').lean();
  return account?.ownerUserId ?? null;
}

export async function touchApiKeyLastUsed(accountId: string, keyId: string): Promise<void> {
  assertAccountId(accountId);
  await connectDb();
  await ApiKeyModel.updateOne({ _id: keyId, accountId }, { $set: { lastUsedAt: new Date() } });
}

// --- webhook_endpoints ---
export async function createWebhookEndpoint(
  accountId: string,
  createdBy: string,
  input: { url: string; secret: string; events: string[]; isActive?: boolean },
) {
  assertAccountId(accountId);
  await connectDb();
  const doc = await WebhookEndpointModel.create({
    _id: newUuid(),
    accountId,
    createdBy,
    url: input.url,
    secret: input.secret,
    events: input.events,
    isActive: input.isActive ?? true,
  });
  return {
    id: doc._id,
    account_id: doc.accountId,
    url: doc.url,
    events: doc.events,
    is_active: doc.isActive,
    failure_count: doc.failureCount,
    last_delivery_at: null,
    created_at: doc.createdAt.toISOString(),
  };
}

export async function listWebhookEndpoints(accountId: string) {
  assertAccountId(accountId);
  await connectDb();
  const rows = await WebhookEndpointModel.find({ accountId }).sort({ createdAt: -1 }).lean();
  return rows.map((doc) => ({
    id: doc._id,
    account_id: doc.accountId,
    url: doc.url,
    events: doc.events,
    is_active: doc.isActive,
    failure_count: doc.failureCount,
    last_delivery_at: doc.lastDeliveryAt ? doc.lastDeliveryAt.toISOString() : null,
    created_at: doc.createdAt.toISOString(),
  }));
}

export async function deleteWebhookEndpoint(accountId: string, endpointId: string): Promise<boolean> {
  assertAccountId(accountId);
  await connectDb();
  const res = await WebhookEndpointModel.deleteOne({ _id: endpointId, accountId });
  return res.deletedCount === 1;
}

export async function getWebhookEndpointById(accountId: string, endpointId: string) {
  assertAccountId(accountId);
  await connectDb();
  const doc = await WebhookEndpointModel.findOne({ _id: endpointId, accountId }).lean();
  if (!doc) return null;
  return {
    id: doc._id,
    url: doc.url,
    events: doc.events,
    is_active: doc.isActive,
    failure_count: doc.failureCount,
    last_delivery_at: doc.lastDeliveryAt ? doc.lastDeliveryAt.toISOString() : null,
    created_at: doc.createdAt.toISOString(),
  };
}

export async function updateWebhookEndpoint(
  accountId: string,
  endpointId: string,
  patch: { url?: string; events?: string[]; isActive?: boolean },
) {
  assertAccountId(accountId);
  await connectDb();
  const set: Record<string, unknown> = {};
  if (patch.url !== undefined) set.url = patch.url;
  if (patch.events !== undefined) set.events = patch.events;
  if (patch.isActive !== undefined) {
    set.isActive = patch.isActive;
    if (patch.isActive === true) set.failureCount = 0;
  }
  const doc = await WebhookEndpointModel.findOneAndUpdate(
    { _id: endpointId, accountId },
    { $set: set },
    { returnDocument: 'after', runValidators: true },
  ).lean();
  if (!doc) return null;
  return {
    id: doc._id,
    url: doc.url,
    events: doc.events,
    is_active: doc.isActive,
    failure_count: doc.failureCount,
    last_delivery_at: doc.lastDeliveryAt ? doc.lastDeliveryAt.toISOString() : null,
    created_at: doc.createdAt.toISOString(),
  };
}

export async function listActiveWebhookEndpointsForEvent(
  accountId: string,
  event: string,
): Promise<Array<{ id: string; url: string; secret: string }>> {
  assertAccountId(accountId);
  await connectDb();
  const rows = await WebhookEndpointModel.find({
    accountId,
    isActive: true,
    events: event,
  })
    .select('_id url secret')
    .lean();
  return rows.map((r) => ({ id: r._id, url: r.url, secret: r.secret }));
}

export async function recordWebhookSuccess(accountId: string, endpointId: string): Promise<void> {
  assertAccountId(accountId);
  await connectDb();
  await WebhookEndpointModel.updateOne(
    { _id: endpointId, accountId },
    { $set: { failureCount: 0, lastDeliveryAt: new Date() } },
  );
}

/**
 * Replaces public.record_webhook_failure RPC (migration 028).
 * Atomic increment that auto-disables when failureCount + 1 >= maxFailures (never re-enables).
 */
export async function recordWebhookFailure(
  accountId: string,
  endpointId: string,
  maxFailures: number,
): Promise<{ failureCount: number; isActive: boolean } | null> {
  assertAccountId(accountId);
  await connectDb();
  const updated = await WebhookEndpointModel.findOneAndUpdate(
    { _id: endpointId, accountId },
    [
      {
        $set: {
          failureCount: { $add: ['$failureCount', 1] },
          isActive: {
            $cond: [{ $gte: [{ $add: ['$failureCount', 1] }, maxFailures] }, false, '$isActive'],
          },
        },
      },
    ],
    { returnDocument: 'after', updatePipeline: true },
  ).lean();
  if (!updated) return null;
  return { failureCount: updated.failureCount, isActive: updated.isActive };
}

// --- media_assets (Cloudinary metadata keyed by logical <bucket>/<path>) ---
export async function upsertMediaAsset(
  accountId: string,
  input: {
    bucket: MediaBucket;
    path: string;
    publicId: string;
    resourceType: CloudinaryResourceType;
    format: string | null;
    mimeType: string;
    bytes: number;
    createdByUserId: string | null;
  },
): Promise<IMediaAsset> {
  assertAccountId(accountId);
  await connectDb();
  const logicalKey = `${input.bucket}/${input.path}`;
  const doc = await MediaAssetModel.findOneAndUpdate(
    { logicalKey, accountId },
    {
      $set: {
        bucket: input.bucket,
        path: input.path,
        logicalKey,
        publicId: input.publicId,
        resourceType: input.resourceType,
        deliveryType: 'authenticated' as const,
        format: input.format,
        mimeType: input.mimeType,
        bytes: input.bytes,
        createdByUserId: input.createdByUserId,
      },
      $setOnInsert: { _id: newUuid(), accountId },
    },
    { upsert: true, returnDocument: 'after', runValidators: true },
  ).lean();
  return doc!;
}

export async function getMediaAssetByLogicalKey(
  accountId: string,
  bucket: MediaBucket,
  path: string,
): Promise<IMediaAsset | null> {
  assertAccountId(accountId);
  await connectDb();
  return MediaAssetModel.findOne({ accountId, logicalKey: `${bucket}/${path}` }).lean();
}

export async function deleteMediaAssetByLogicalKey(
  accountId: string,
  bucket: MediaBucket,
  path: string,
): Promise<boolean> {
  assertAccountId(accountId);
  await connectDb();
  const res = await MediaAssetModel.deleteOne({ accountId, logicalKey: `${bucket}/${path}` });
  return res.deletedCount === 1;
}

// --- Named maintenance exception for scripts/reencrypt-secrets.mts ---
export async function reencryptAllSecrets(
  isStale: (value: string) => boolean,
  reencrypt: (value: string) => string,
  dryRun = false,
): Promise<Array<{ table: string; scanned: number; rotated: number }>> {
  await connectDb();
  const summary: Array<{ table: string; scanned: number; rotated: number }> = [];

  const specs = [
    { name: 'whatsapp_configs', model: WhatsappConfigModel, cols: ['accessToken', 'verifyToken'] },
    { name: 'ai_configs', model: AiConfigModel, cols: ['apiKey', 'embeddingsApiKey'] },
    { name: 'webhook_endpoints', model: WebhookEndpointModel, cols: ['secret'] },
  ] as const;

  for (const spec of specs) {
    let scanned = 0;
    let rotated = 0;
    const rows = await (spec.model as typeof WhatsappConfigModel).find({}).lean();
    for (const row of rows) {
      scanned += 1;
      const patch: Record<string, string> = {};
      for (const col of spec.cols) {
        const val = (row as unknown as Record<string, unknown>)[col];
        if (typeof val === 'string' && val.length > 0 && isStale(val)) {
          patch[col] = reencrypt(val);
        }
      }
      if (Object.keys(patch).length > 0) {
        rotated += 1;
        if (!dryRun) {
          await (spec.model as typeof WhatsappConfigModel).updateOne(
            { _id: row._id, accountId: row.accountId },
            { $set: patch },
          );
        }
      }
    }
    summary.push({ table: spec.name, scanned, rotated });
  }

  return summary;
}
