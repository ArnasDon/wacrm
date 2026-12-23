import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { connectDb, disconnectDb, mongoose } from '../mongoose';
import { newUuid } from '../schema-helpers';
import {
  ALL_MODELS,
  DealModel,
  MessageModel,
  NotificationModel,
  PipelineModel,
  PipelineStageModel,
  WhatsappConfigModel,
} from '../models';
import { ensurePersonalAccountForUser } from './account.repo';
import { getDashboardOverview } from './dashboard.repo';
import {
  countUnreadUserNotifications,
  createApiKey,
  createWebhookEndpoint,
  findActiveApiKeyByHash,
  listAccountPresence,
  listUserNotifications,
  markNotificationRead,
  probeMongoDatabase,
  recordWebhookFailure,
  reencryptAllSecrets,
  revokeApiKey,
  touchPresence,
  upsertMediaAsset,
  getMediaAssetByLogicalKey,
} from './platform.repo';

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

describe('Platform & Dashboard repositories (Phase 3 Group 6, replica set)', () => {
  it('pings MongoDB cleanly for /api/health', async () => {
    expect(await probeMongoDatabase()).toBe('ok');
  });

  it('enforces per-user isolation on notifications and supports presence upserts', async () => {
    const u1 = newUuid();
    const u2 = newUuid();
    const { account } = await ensurePersonalAccountForUser({ userId: u1, email: 'u1@test.com' });

    const n1 = await NotificationModel.create({
      _id: newUuid(),
      accountId: account._id,
      userId: u1,
      title: 'For u1',
    });

    // u2 cannot see or mark u1's notification
    expect(await listUserNotifications(account._id, u2)).toHaveLength(0);
    expect(await markNotificationRead(account._id, u2, n1._id)).toBe(false);
    expect(await countUnreadUserNotifications(account._id, u1)).toBe(1);

    // u1 marks read
    expect(await markNotificationRead(account._id, u1, n1._id)).toBe(true);
    expect(await countUnreadUserNotifications(account._id, u1)).toBe(0);

    // Presence upsert
    await touchPresence(account._id, u1, 'online');
    await touchPresence(account._id, u1, 'away');
    const presence = await listAccountPresence(account._id);
    expect(presence).toHaveLength(1);
    expect(presence[0].status).toBe('away');
  });

  it('handles API key lifecycle, concurrent webhook failures auto-disable, media_assets, and secret rotation', async () => {
    const ownerA = newUuid();
    const ownerB = newUuid();
    const { account: accA } = await ensurePersonalAccountForUser({ userId: ownerA, email: 'a@test.com' });
    const { account: accB } = await ensurePersonalAccountForUser({ userId: ownerB, email: 'b@test.com' });

    // API key lookup skips revoked / expired
    const live = await createApiKey(accA._id, ownerA, {
      name: 'CI',
      keyPrefix: 'wacrm_live_1',
      keyHash: 'hash-live',
      scopes: ['messages:read'],
    });
    expect(await findActiveApiKeyByHash('hash-live')).toMatchObject({
      id: live.id,
      account_id: accA._id,
    });
    expect(await revokeApiKey(accB._id, live.id)).toBe(false);
    expect(await revokeApiKey(accA._id, live.id)).toBe(true);
    expect(await findActiveApiKeyByHash('hash-live')).toBeNull();

    // Concurrent webhook failures auto-disable at maxFailures = 3
    const ep = await createWebhookEndpoint(accA._id, ownerA, {
      url: 'https://example.com/hook',
      secret: 'legacy-secret',
      events: ['message.received'],
    });
    await Promise.all([
      recordWebhookFailure(accA._id, ep.id, 3),
      recordWebhookFailure(accA._id, ep.id, 3),
      recordWebhookFailure(accA._id, ep.id, 3),
    ]);
    const after4 = await recordWebhookFailure(accA._id, ep.id, 3);
    expect(after4).toEqual({ failureCount: 4, isActive: false });

    // media_assets scoped by account
    await upsertMediaAsset(accA._id, {
      bucket: 'chat-media',
      path: `account-${accA._id}/file.png`,
      publicId: 'wacrm/file',
      resourceType: 'image',
      format: 'png',
      mimeType: 'image/png',
      bytes: 100,
      createdByUserId: ownerA,
    });
    expect(
      await getMediaAssetByLogicalKey(accA._id, 'chat-media', `account-${accA._id}/file.png`),
    ).not.toBeNull();
    expect(
      await getMediaAssetByLogicalKey(accB._id, 'chat-media', `account-${accA._id}/file.png`),
    ).toBeNull();

    // Secret rotation dry-run vs live
    await WhatsappConfigModel.create({
      _id: newUuid(),
      accountId: accA._id,
      userId: ownerA,
      phoneNumberId: 'pn-rot',
      accessToken: 'legacy-token',
    });
    const dry = await reencryptAllSecrets(
      (v) => v.startsWith('legacy-'),
      (v) => `v2:${v}`,
      true,
    );
    expect(dry.find((r) => r.table === 'whatsapp_configs')?.rotated).toBe(1);
    expect((await WhatsappConfigModel.findOne({ accountId: accA._id }))?.accessToken).toBe(
      'legacy-token',
    );
    await reencryptAllSecrets(
      (v) => v.startsWith('legacy-'),
      (v) => `v2:${v}`,
      false,
    );
    expect((await WhatsappConfigModel.findOne({ accountId: accA._id }))?.accessToken).toBe(
      'v2:legacy-token',
    );
  });

  it('computes timezone-aware dashboard_overview aggregation', async () => {
    const owner = newUuid();
    const { account } = await ensurePersonalAccountForUser({ userId: owner, email: 'dash@test.com' });
    const pipe = await PipelineModel.create({
      _id: newUuid(),
      accountId: account._id,
      userId: owner,
      name: 'Sales',
    });
    const stage = await PipelineStageModel.create({
      _id: newUuid(),
      accountId: account._id,
      pipelineId: pipe._id,
      name: 'Won',
    });
    const now = new Date('2026-12-24T12:00:00Z');
    await DealModel.create({
      _id: newUuid(),
      accountId: account._id,
      userId: owner,
      pipelineId: pipe._id,
      stageId: stage._id,
      title: 'Big',
      value: 2500,
      status: 'won',
      closedAt: new Date('2026-12-23T10:00:00Z'),
    });
    await MessageModel.create([
      {
        _id: newUuid(),
        accountId: account._id,
        conversationId: newUuid(),
        senderType: 'customer',
        contentType: 'text',
        createdAt: new Date('2026-12-23T18:00:00Z'),
      },
      {
        _id: newUuid(),
        accountId: account._id,
        conversationId: newUuid(),
        senderType: 'agent',
        contentType: 'text',
        status: 'failed',
        createdAt: new Date('2026-12-23T19:00:00Z'),
      },
    ]);

    const overview = await getDashboardOverview(account._id, 7, 'Asia/Kolkata', now);
    expect(overview.timeZone).toBe('Asia/Kolkata');
    expect(overview.kpis.dealsWon).toBe(1);
    expect(overview.kpis.dealsWonValue).toBe(2500);
    expect(overview.attention.failed).toBe(1);
    expect(overview.volume.series.reduce((s, p) => s + p.incoming, 0)).toBe(1);
    expect(overview.volume.series.reduce((s, p) => s + p.outgoing, 0)).toBe(1);
  });
});
