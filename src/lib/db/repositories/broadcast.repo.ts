import { connectDb } from '../mongoose';
import { newUuid } from '../schema-helpers';
import { withTransaction } from '../transaction';
import {
  BroadcastModel,
  BroadcastRecipientModel,
  ContactModel,
  type BroadcastRecipientStatus,
  type BroadcastStatus,
  type IBroadcast,
  type IBroadcastRecipient,
} from '../models';
import { toContactDto, type ContactDto } from './contact.repo';
import { assertAccountId, deleteBroadcastWithIntegrity } from './integrity';

export const DELIVERY_LEASE_MS = 5 * 60 * 1000;
export const DELIVERY_LOCK_STALE_MS = 30 * 60 * 1000;

type CounterField =
  | 'sentCount'
  | 'deliveredCount'
  | 'readCount'
  | 'repliedCount'
  | 'failedCount';

/** Exact parity with public._bcast_cols_for_status (migration 005). */
export function counterFieldsForStatus(status: BroadcastRecipientStatus): CounterField[] {
  switch (status) {
    case 'sent':
      return ['sentCount'];
    case 'delivered':
      return ['sentCount', 'deliveredCount'];
    case 'read':
      return ['sentCount', 'deliveredCount', 'readCount'];
    case 'replied':
      return ['sentCount', 'deliveredCount', 'readCount', 'repliedCount'];
    case 'failed':
      return ['failedCount'];
    case 'pending':
    default:
      return [];
  }
}

export function counterDelta(
  oldStatus: BroadcastRecipientStatus | null,
  newStatus: BroadcastRecipientStatus | null,
): Record<string, number> {
  if (oldStatus === newStatus) return {};
  const inc: Record<string, number> = {};
  if (oldStatus) {
    for (const col of counterFieldsForStatus(oldStatus)) {
      inc[col] = (inc[col] ?? 0) - 1;
    }
  }
  if (newStatus) {
    for (const col of counterFieldsForStatus(newStatus)) {
      inc[col] = (inc[col] ?? 0) + 1;
    }
  }
  for (const [k, v] of Object.entries(inc)) {
    if (v === 0) delete inc[k];
  }
  return inc;
}

export interface BroadcastDto {
  id: string;
  account_id: string;
  user_id: string;
  name: string;
  template_name: string;
  template_language: string;
  template_variables: unknown;
  audience_filter: unknown;
  scheduled_at: string | null;
  status: BroadcastStatus;
  total_recipients: number;
  sent_count: number;
  delivered_count: number;
  read_count: number;
  replied_count: number;
  failed_count: number;
  delivery_locked_at: string | null;
  delivery_lease_until: string | null;
  created_at: string;
  updated_at: string;
}

export interface BroadcastRecipientDto {
  id: string;
  account_id: string;
  broadcast_id: string;
  contact_id: string | null;
  status: BroadcastRecipientStatus;
  whatsapp_message_id: string | null;
  template_params: unknown;
  sent_at: string | null;
  delivered_at: string | null;
  read_at: string | null;
  replied_at: string | null;
  error_message: string | null;
  created_at: string;
}

export function toBroadcastDto(doc: IBroadcast): BroadcastDto {
  return {
    id: doc._id,
    account_id: doc.accountId,
    user_id: doc.userId,
    name: doc.name,
    template_name: doc.templateName,
    template_language: doc.templateLanguage,
    template_variables: doc.templateVariables ?? null,
    audience_filter: doc.audienceFilter ?? null,
    scheduled_at: doc.scheduledAt ? doc.scheduledAt.toISOString() : null,
    status: doc.status,
    total_recipients: doc.totalRecipients,
    sent_count: doc.sentCount,
    delivered_count: doc.deliveredCount,
    read_count: doc.readCount,
    replied_count: doc.repliedCount,
    failed_count: doc.failedCount,
    delivery_locked_at: doc.deliveryLockedAt ? doc.deliveryLockedAt.toISOString() : null,
    delivery_lease_until: doc.deliveryLeaseUntil ? doc.deliveryLeaseUntil.toISOString() : null,
    created_at: doc.createdAt.toISOString(),
    updated_at: doc.updatedAt.toISOString(),
  };
}

export function toBroadcastRecipientDto(doc: IBroadcastRecipient): BroadcastRecipientDto {
  return {
    id: doc._id,
    account_id: doc.accountId,
    broadcast_id: doc.broadcastId,
    contact_id: doc.contactId ?? null,
    status: doc.status,
    whatsapp_message_id: doc.whatsappMessageId ?? null,
    template_params: doc.templateParams ?? null,
    sent_at: doc.sentAt ? doc.sentAt.toISOString() : null,
    delivered_at: doc.deliveredAt ? doc.deliveredAt.toISOString() : null,
    read_at: doc.readAt ? doc.readAt.toISOString() : null,
    replied_at: doc.repliedAt ? doc.repliedAt.toISOString() : null,
    error_message: doc.errorMessage ?? null,
    created_at: doc.createdAt.toISOString(),
  };
}

export async function listBroadcasts(accountId: string): Promise<BroadcastDto[]> {
  assertAccountId(accountId);
  await connectDb();
  const rows = await BroadcastModel.find({ accountId }).sort({ createdAt: -1 }).lean();
  return rows.map(toBroadcastDto);
}

export async function getBroadcastById(
  accountId: string,
  broadcastId: string,
): Promise<BroadcastDto | null> {
  assertAccountId(accountId);
  await connectDb();
  const doc = await BroadcastModel.findOne({ _id: broadcastId, accountId }).lean();
  return doc ? toBroadcastDto(doc) : null;
}

export async function listBroadcastRecipients(
  accountId: string,
  broadcastId: string,
  status?: BroadcastRecipientStatus,
): Promise<BroadcastRecipientDto[]> {
  assertAccountId(accountId);
  await connectDb();
  const filter: Record<string, unknown> = { accountId, broadcastId };
  if (status) filter.status = status;
  const rows = await BroadcastRecipientModel.find(filter).sort({ createdAt: 1 }).lean();
  return rows.map(toBroadcastRecipientDto);
}

export async function listBroadcastRecipientsWithContacts(
  accountId: string,
  broadcastId: string,
  status?: BroadcastRecipientStatus,
): Promise<Array<BroadcastRecipientDto & { contact: ContactDto | null }>> {
  const recipients = await listBroadcastRecipients(accountId, broadcastId, status);
  const contactIds = [...new Set(recipients.flatMap((r) => (r.contact_id ? [r.contact_id] : [])))];
  if (contactIds.length === 0) {
    return recipients.map((r) => ({ ...r, contact: null }));
  }
  const contacts = await ContactModel.find({
    accountId,
    _id: { $in: contactIds },
  }).lean();
  const byId = new Map(contacts.map((c) => [c._id, toContactDto(c)]));
  return recipients.map((r) => ({
    ...r,
    contact: r.contact_id ? byId.get(r.contact_id) ?? null : null,
  }));
}

export async function finalizeBroadcastStatus(
  accountId: string,
  broadcastId: string,
  status: 'sent' | 'failed',
  heldLease?: Date | null,
): Promise<BroadcastDto | null> {
  assertAccountId(accountId);
  await connectDb();
  const filter: Record<string, unknown> = { _id: broadcastId, accountId };
  if (heldLease === null) {
    filter.deliveryLeaseUntil = null;
  } else if (heldLease instanceof Date) {
    filter.deliveryLeaseUntil = heldLease;
  }
  const updated = await BroadcastModel.findOneAndUpdate(
    filter,
    { $set: { status, deliveryLeaseUntil: null } },
    { returnDocument: 'after', runValidators: true },
  ).lean();
  return updated ? toBroadcastDto(updated) : null;
}

/**
 * Replaces public.create_broadcast_with_recipients RPC (migration 049).
 * Atomic transaction: either the broadcast and ALL recipients commit, or nothing does.
 */
export async function createBroadcastWithRecipients(
  accountId: string,
  userId: string,
  input: {
    name: string;
    templateName: string;
    templateLanguage?: string;
    templateVariables?: unknown;
    audienceFilter?: unknown;
    scheduledAt?: Date | null;
    status?: BroadcastStatus;
    recipients: Array<{
      contactId: string | null;
      templateParams?: unknown;
      whatsappMessageId?: string | null;
    }>;
  },
): Promise<{ broadcast: BroadcastDto; recipients: BroadcastRecipientDto[] }> {
  assertAccountId(accountId);
  return withTransaction(async (session) => {
    const broadcastId = newUuid();
    const [broadcast] = await BroadcastModel.create(
      [
        {
          _id: broadcastId,
          accountId,
          userId,
          name: input.name,
          templateName: input.templateName,
          templateLanguage: input.templateLanguage ?? 'en_US',
          templateVariables: input.templateVariables ?? null,
          audienceFilter: input.audienceFilter ?? null,
          scheduledAt: input.scheduledAt ?? null,
          status: input.status ?? 'draft',
          totalRecipients: input.recipients.length,
        },
      ],
      { session },
    );

    const recipientDocs =
      input.recipients.length > 0
        ? await BroadcastRecipientModel.insertMany(
            input.recipients.map((r) => ({
              _id: newUuid(),
              accountId,
              broadcastId,
              contactId: r.contactId,
              templateParams: r.templateParams ?? null,
              whatsappMessageId: r.whatsappMessageId ?? null,
              status: 'pending' as const,
            })),
            { session },
          )
        : [];

    return {
      broadcast: toBroadcastDto(broadcast),
      recipients: recipientDocs.map(toBroadcastRecipientDto),
    };
  });
}

export async function deleteBroadcast(accountId: string, broadcastId: string): Promise<boolean> {
  assertAccountId(accountId);
  await connectDb();
  return deleteBroadcastWithIntegrity(accountId, broadcastId);
}

/**
 * Replaces public.acquire_broadcast_delivery_lease RPC (migration 058).
 * Atomic conditional claim; returns the new lease Date token or null if busy.
 */
export async function acquireBroadcastDeliveryLease(
  accountId: string,
  broadcastId: string,
  now: Date = new Date(),
): Promise<Date | null> {
  assertAccountId(accountId);
  await connectDb();
  const staleLockCutoff = new Date(now.getTime() - DELIVERY_LOCK_STALE_MS);
  const nextLease = new Date(now.getTime() + DELIVERY_LEASE_MS);

  const updated = await BroadcastModel.findOneAndUpdate(
    {
      _id: broadcastId,
      accountId,
      $and: [
        { $or: [{ deliveryLeaseUntil: null }, { deliveryLeaseUntil: { $lt: now } }] },
        { $or: [{ deliveryLockedAt: null }, { deliveryLockedAt: { $lt: staleLockCutoff } }] },
      ],
    },
    { $set: { deliveryLeaseUntil: nextLease } },
    { returnDocument: 'after' },
  ).lean();

  return updated?.deliveryLeaseUntil ?? null;
}

/**
 * Replaces public.renew_broadcast_delivery_lease RPC (migration 058).
 * Succeeds only if caller still holds the exact `held` lease timestamp token.
 */
export async function renewBroadcastDeliveryLease(
  accountId: string,
  broadcastId: string,
  held: Date,
  now: Date = new Date(),
): Promise<Date | null> {
  assertAccountId(accountId);
  await connectDb();
  const nextLease = new Date(now.getTime() + DELIVERY_LEASE_MS);

  const updated = await BroadcastModel.findOneAndUpdate(
    {
      _id: broadcastId,
      accountId,
      deliveryLeaseUntil: held,
    },
    { $set: { deliveryLeaseUntil: nextLease } },
    { returnDocument: 'after' },
  ).lean();

  return updated?.deliveryLeaseUntil ?? null;
}

export async function releaseBroadcastDeliveryLease(
  accountId: string,
  broadcastId: string,
  held?: Date,
): Promise<void> {
  assertAccountId(accountId);
  await connectDb();
  const filter: Record<string, unknown> = { _id: broadcastId, accountId };
  if (held) filter.deliveryLeaseUntil = held;
  await BroadcastModel.updateOne(filter, {
    $set: { deliveryLeaseUntil: null, deliveryLockedAt: null },
  });
}

/** Replaces public.broadcast_delivery_in_flight RPC (migration 058). */
export async function isBroadcastDeliveryInFlight(
  accountId: string,
  broadcastId: string,
  now: Date = new Date(),
): Promise<boolean> {
  assertAccountId(accountId);
  await connectDb();
  const staleLockCutoff = new Date(now.getTime() - DELIVERY_LOCK_STALE_MS);
  const hit = await BroadcastModel.exists({
    _id: broadcastId,
    accountId,
    $or: [{ deliveryLockedAt: { $gt: staleLockCutoff } }, { deliveryLeaseUntil: { $gt: now } }],
  });
  return Boolean(hit);
}

const RECIPIENT_RANK: Record<BroadcastRecipientStatus, number> = {
  pending: 0,
  sent: 1,
  delivered: 2,
  read: 3,
  replied: 4,
  failed: 5,
};

/**
 * Transactional, idempotent recipient status change + incremental broadcast counter update
 * (replaces broadcast_recipient_aggregate_trigger from migration 005).
 * Safe under repeated or concurrent webhook deliveries!
 */
export async function transitionBroadcastRecipientStatus(
  accountId: string,
  recipientId: string,
  nextStatus: BroadcastRecipientStatus,
  meta: {
    whatsappMessageId?: string | null;
    errorMessage?: string | null;
    at?: Date;
  } = {},
): Promise<{ changed: boolean; recipient: BroadcastRecipientDto | null }> {
  assertAccountId(accountId);
  return withTransaction(async (session) => {
    const existing = await BroadcastRecipientModel.findOne({
      _id: recipientId,
      accountId,
    }).session(session);
    if (!existing) return { changed: false, recipient: null };

    // Idempotent / no-regression check
    const oldStatus = existing.status;
    if (oldStatus === nextStatus) {
      return { changed: false, recipient: toBroadcastRecipientDto(existing) };
    }
    if (
      oldStatus !== 'pending' &&
      nextStatus !== 'failed' &&
      oldStatus !== 'failed' &&
      RECIPIENT_RANK[nextStatus] < RECIPIENT_RANK[oldStatus]
    ) {
      return { changed: false, recipient: toBroadcastRecipientDto(existing) };
    }

    const at = meta.at ?? new Date();
    const set: Record<string, unknown> = { status: nextStatus };
    if (meta.whatsappMessageId !== undefined) set.whatsappMessageId = meta.whatsappMessageId;
    if (meta.errorMessage !== undefined) set.errorMessage = meta.errorMessage;
    if (nextStatus === 'sent' && !existing.sentAt) set.sentAt = at;
    if (nextStatus === 'delivered' && !existing.deliveredAt) set.deliveredAt = at;
    if (nextStatus === 'read' && !existing.readAt) set.readAt = at;
    if (nextStatus === 'replied' && !existing.repliedAt) set.repliedAt = at;

    // Guarded update on previous status ensures concurrent duplicate webhooks cannot double-count
    const updated = await BroadcastRecipientModel.findOneAndUpdate(
      { _id: recipientId, accountId, status: oldStatus },
      { $set: set },
      { session, returnDocument: 'after' },
    ).lean();
    if (!updated) {
      return { changed: false, recipient: toBroadcastRecipientDto(existing) };
    }

    const inc = counterDelta(oldStatus, nextStatus);
    if (Object.keys(inc).length > 0) {
      await BroadcastModel.updateOne(
        { _id: existing.broadcastId, accountId },
        { $inc: inc },
        { session },
      );
    }

    return { changed: true, recipient: toBroadcastRecipientDto(updated) };
  });
}

/** Safety-net aggregation rebuild (replaces public.recompute_broadcast_counts). */
export async function recomputeBroadcastCounts(
  accountId: string,
  broadcastId: string,
): Promise<BroadcastDto | null> {
  assertAccountId(accountId);
  await connectDb();

  const grouped = await BroadcastRecipientModel.aggregate<{ _id: BroadcastRecipientStatus; count: number }>([
    { $match: { accountId, broadcastId } },
    { $group: { _id: '$status', count: { $sum: 1 } } },
  ]);

  const counts = {
    totalRecipients: 0,
    sentCount: 0,
    deliveredCount: 0,
    readCount: 0,
    repliedCount: 0,
    failedCount: 0,
  };
  for (const row of grouped) {
    counts.totalRecipients += row.count;
    for (const col of counterFieldsForStatus(row._id)) {
      counts[col] += row.count;
    }
  }

  const updated = await BroadcastModel.findOneAndUpdate(
    { _id: broadcastId, accountId },
    { $set: counts },
    { returnDocument: 'after' },
  ).lean();
  return updated ? toBroadcastDto(updated) : null;
}

/**
 * Atomic server-side delivery lock claim for broadcast resume/retry.
 * Succeeds only when neither deliveryLockedAt (within stale window) nor deliveryLeaseUntil is active.
 */
export async function claimBroadcastDeliveryLock(
  accountId: string,
  broadcastId: string,
  now: Date = new Date(),
): Promise<boolean> {
  assertAccountId(accountId);
  await connectDb();
  const staleCutoff = new Date(now.getTime() - DELIVERY_LOCK_STALE_MS);
  const res = await BroadcastModel.updateOne(
    {
      _id: broadcastId,
      accountId,
      $and: [
        { $or: [{ deliveryLockedAt: null }, { deliveryLockedAt: { $lt: staleCutoff } }] },
        { $or: [{ deliveryLeaseUntil: null }, { deliveryLeaseUntil: { $lt: now } }] },
      ],
    },
    { $set: { deliveryLockedAt: now, deliveryLeaseUntil: null } },
  );
  return res.modifiedCount === 1;
}

export async function releaseBroadcastDeliveryLock(
  accountId: string,
  broadcastId: string,
): Promise<void> {
  assertAccountId(accountId);
  await connectDb();
  await BroadcastModel.updateOne(
    { _id: broadcastId, accountId },
    { $set: { deliveryLockedAt: null } },
  );
}

export async function markBroadcastSending(
  accountId: string,
  broadcastId: string,
): Promise<void> {
  assertAccountId(accountId);
  await connectDb();
  await BroadcastModel.updateOne(
    { _id: broadcastId, accountId },
    { $set: { status: 'sending' } },
  );
}

export async function countBroadcastRecipientsByStatus(
  accountId: string,
  broadcastId: string,
  status?: BroadcastRecipientStatus,
): Promise<number> {
  assertAccountId(accountId);
  await connectDb();
  const filter: Record<string, unknown> = { accountId, broadcastId };
  if (status) filter.status = status;
  return BroadcastRecipientModel.countDocuments(filter);
}

export async function listBroadcastRecipientsForResume(
  accountId: string,
  broadcastId: string,
  statuses: readonly BroadcastRecipientStatus[],
  skip: number,
  limit: number,
): Promise<{
  total: number;
  rows: Array<BroadcastRecipientDto & { contactPhone: string | null }>;
}> {
  assertAccountId(accountId);
  await connectDb();
  const filter = { accountId, broadcastId, status: { $in: [...statuses] } };
  const [total, rawRows] = await Promise.all([
    BroadcastRecipientModel.countDocuments(filter),
    BroadcastRecipientModel.find(filter)
      .sort({ createdAt: 1, _id: 1 })
      .skip(skip)
      .limit(limit)
      .lean(),
  ]);
  const contactIds = [...new Set(rawRows.flatMap((r) => (r.contactId ? [r.contactId] : [])))];
  const contacts = contactIds.length
    ? await ContactModel.find({ accountId, _id: { $in: contactIds } })
        .select('_id phone')
        .lean()
    : [];
  const phoneById = new Map(contacts.map((c) => [c._id, c.phone ?? null]));
  return {
    total,
    rows: rawRows.map((r) => ({
      ...toBroadcastRecipientDto(r),
      contactPhone: r.contactId ? (phoneById.get(r.contactId) ?? null) : null,
    })),
  };
}

export async function findBroadcastRecipientsByWamid(
  accountId: string,
  whatsappMessageId: string,
): Promise<BroadcastRecipientDto[]> {
  assertAccountId(accountId);
  await connectDb();
  const rows = await BroadcastRecipientModel.find({ accountId, whatsappMessageId }).lean();
  return rows.map(toBroadcastRecipientDto);
}

export async function findLatestBroadcastRecipientForContact(
  accountId: string,
  contactId: string,
): Promise<BroadcastRecipientDto | null> {
  assertAccountId(accountId);
  await connectDb();
  const doc = await BroadcastRecipientModel.findOne({ accountId, contactId })
    .sort({ createdAt: -1 })
    .lean();
  return doc ? toBroadcastRecipientDto(doc) : null;
}
