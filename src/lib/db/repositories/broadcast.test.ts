import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { connectDb, disconnectDb, mongoose } from '../mongoose';
import { newUuid } from '../schema-helpers';
import { ALL_MODELS, BroadcastModel, BroadcastRecipientModel } from '../models';
import { ensurePersonalAccountForUser } from './account.repo';
import {
  acquireBroadcastDeliveryLease,
  createBroadcastWithRecipients,
  deleteBroadcast,
  getBroadcastById,
  isBroadcastDeliveryInFlight,
  recomputeBroadcastCounts,
  releaseBroadcastDeliveryLease,
  renewBroadcastDeliveryLease,
  transitionBroadcastRecipientStatus,
} from './broadcast.repo';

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

describe('Broadcast repository (Phase 3 Group 3, replica set)', () => {
  it('rolls back broadcast parent when recipient insert violates unique wamid', async () => {
    const owner = newUuid();
    const { account } = await ensurePersonalAccountForUser({ userId: owner, email: 'b@test.com' });

    await expect(
      createBroadcastWithRecipients(account._id, owner, {
        name: 'Atomic fail',
        templateName: 'tpl',
        recipients: [
          { contactId: newUuid(), whatsappMessageId: 'wamid.dup' },
          { contactId: newUuid(), whatsappMessageId: 'wamid.dup' },
        ],
      }),
    ).rejects.toThrow();

    expect(await BroadcastModel.countDocuments()).toBe(0);
    expect(await BroadcastRecipientModel.countDocuments()).toBe(0);
  });

  it('allows only one concurrent delivery lease holder, validates renew token, and supports stale takeover', async () => {
    const owner = newUuid();
    const { account } = await ensurePersonalAccountForUser({ userId: owner, email: 'l@test.com' });
    const { broadcast } = await createBroadcastWithRecipients(account._id, owner, {
      name: 'Lease test',
      templateName: 'tpl',
      recipients: [],
    });

    const now = new Date('2026-12-24T00:00:00Z');
    const claims = await Promise.all(
      [1, 2, 3, 4, 5].map(() => acquireBroadcastDeliveryLease(account._id, broadcast.id, now)),
    );
    const held = claims.filter((c): c is Date => c instanceof Date);
    expect(held).toHaveLength(1);
    expect(await isBroadcastDeliveryInFlight(account._id, broadcast.id, now)).toBe(true);

    // Wrong token cannot renew
    expect(
      await renewBroadcastDeliveryLease(account._id, broadcast.id, new Date(now.getTime() + 1), now),
    ).toBeNull();

    // Right token renews cleanly
    const renewed = await renewBroadcastDeliveryLease(account._id, broadcast.id, held[0], now);
    expect(renewed).not.toBeNull();

    // Release clears in-flight state
    await releaseBroadcastDeliveryLease(account._id, broadcast.id, renewed!);
    expect(await isBroadcastDeliveryInFlight(account._id, broadcast.id, now)).toBe(false);

    // Stale takeover works after expiry
    const claimed2 = await acquireBroadcastDeliveryLease(account._id, broadcast.id, now);
    expect(claimed2).not.toBeNull();
    const afterExpiry = new Date(claimed2!.getTime() + 1000);
    expect(await acquireBroadcastDeliveryLease(account._id, broadcast.id, afterExpiry)).not.toBeNull();
  });

  it('keeps incremental counters exact under concurrent duplicate webhooks and recomputes accurately', async () => {
    const ownerA = newUuid();
    const ownerB = newUuid();
    const { account: accA } = await ensurePersonalAccountForUser({ userId: ownerA, email: 'a@test.com' });
    const { account: accB } = await ensurePersonalAccountForUser({ userId: ownerB, email: 'b@test.com' });

    const { broadcast, recipients } = await createBroadcastWithRecipients(accA._id, ownerA, {
      name: 'Counters',
      templateName: 'tpl',
      recipients: [{ contactId: newUuid() }, { contactId: newUuid() }, { contactId: newUuid() }],
    });

    const [r1, r2, r3] = recipients;

    // Repeated concurrent "delivered" webhooks for r1 must count ONCE
    const dupResults = await Promise.all([
      transitionBroadcastRecipientStatus(accA._id, r1.id, 'delivered'),
      transitionBroadcastRecipientStatus(accA._id, r1.id, 'delivered'),
      transitionBroadcastRecipientStatus(accA._id, r1.id, 'delivered'),
    ]);
    expect(dupResults.filter((x) => x.changed)).toHaveLength(1);

    // Progress r1 -> read -> replied, r2 -> sent, r3 -> failed
    await transitionBroadcastRecipientStatus(accA._id, r1.id, 'read');
    await transitionBroadcastRecipientStatus(accA._id, r1.id, 'replied');
    // Regression guard: delivered cannot overwrite replied
    const reg = await transitionBroadcastRecipientStatus(accA._id, r1.id, 'delivered');
    expect(reg.changed).toBe(false);

    await transitionBroadcastRecipientStatus(accA._id, r2.id, 'sent');
    await transitionBroadcastRecipientStatus(accA._id, r3.id, 'failed', {
      errorMessage: 'blocked',
    });

    const b = await getBroadcastById(accA._id, broadcast.id);
    expect(b).toMatchObject({
      total_recipients: 3,
      sent_count: 2, // r1 (replied) + r2 (sent)
      delivered_count: 1, // r1
      read_count: 1, // r1
      replied_count: 1, // r1
      failed_count: 1, // r3
    });

    // Cross-account isolation
    expect(await getBroadcastById(accB._id, broadcast.id)).toBeNull();
    expect(await deleteBroadcast(accB._id, broadcast.id)).toBe(false);

    // Recompute matches incremental counts identically
    const recomputed = await recomputeBroadcastCounts(accA._id, broadcast.id);
    expect(recomputed).toMatchObject({
      total_recipients: 3,
      sent_count: 2,
      delivered_count: 1,
      read_count: 1,
      replied_count: 1,
      failed_count: 1,
    });

    // Cascade delete cleans up recipients
    expect(await deleteBroadcast(accA._id, broadcast.id)).toBe(true);
    expect(await BroadcastRecipientModel.countDocuments({ broadcastId: broadcast.id })).toBe(0);
  });
});
