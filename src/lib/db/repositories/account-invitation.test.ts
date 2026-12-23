import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { connectDb, disconnectDb, mongoose } from '../mongoose';
import { newUuid } from '../schema-helpers';
import {
  ALL_MODELS,
  AccountInvitationModel,
  AccountModel,
  AiConfigModel,
  ContactModel,
  ConversationModel,
  DealModel,
  NotificationModel,
  PipelineModel,
  PipelineStageModel,
  ProfileModel,
} from '../models';
import {
  ensurePersonalAccountForUser,
  leaveAccount,
  listAccountMembers,
  removeAccountMember,
  setMemberRole,
  transferAccountOwnership,
  updateAccountSettings,
  updateProfileAllowListed,
} from './account.repo';
import {
  createInvitation,
  peekInvitationByTokenHash,
  redeemInvitationByTokenHash,
  revokeInvitation,
} from './invitation.repo';
import {
  AccountConflictError,
  AccountForbiddenError,
  AccountValidationError,
} from './account-errors';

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

describe('account & invitation repositories (Phase 2, replica set)', () => {
  it('ensurePersonalAccountForUser is idempotent and safe under concurrent retries', async () => {
    const userId = newUuid();
    const [r1, r2] = await Promise.all([
      ensurePersonalAccountForUser({ userId, email: 'retry@test.com', fullName: 'Retry User' }),
      ensurePersonalAccountForUser({ userId, email: 'retry@test.com', fullName: 'Retry User' }),
    ]);

    expect(r1.account._id).toBe(r2.account._id);
    expect(r1.profile._id).toBe(r2.profile._id);
    expect(await AccountModel.countDocuments({ ownerUserId: userId })).toBe(1);
    expect(await ProfileModel.countDocuments({ userId })).toBe(1);
  });

  it('supports invite peek, revoke, expiry, redeem, and prevents concurrent double-redeem', async () => {
    const ownerId = newUuid();
    const joiner1 = newUuid();
    const joiner2 = newUuid();
    const { account: team } = await ensurePersonalAccountForUser({
      userId: ownerId,
      email: 'owner@test.com',
      fullName: 'Owner',
    });
    await ensurePersonalAccountForUser({ userId: joiner1, email: 'j1@test.com', fullName: 'J1' });
    await ensurePersonalAccountForUser({ userId: joiner2, email: 'j2@test.com', fullName: 'J2' });

    expect(await peekInvitationByTokenHash('missing')).toEqual({ ok: false, reason: 'not_found' });

    const expiredInv = await createInvitation(team._id, ownerId, {
      tokenHash: 'hash-expired',
      role: 'agent',
      label: 'Old',
      expiresAt: new Date(Date.now() - 10_000),
    });
    expect(await peekInvitationByTokenHash('hash-expired')).toEqual({
      ok: false,
      reason: 'expired',
    });
    expect(await revokeInvitation(team._id, expiredInv.id)).toBe(true);
    expect(await revokeInvitation(newUuid(), expiredInv.id)).toBe(false);

    await createInvitation(team._id, ownerId, {
      tokenHash: 'hash-live',
      role: 'agent',
      label: 'Live',
      expiresAt: new Date(Date.now() + 3600_000),
    });
    const peek = await peekInvitationByTokenHash('hash-live');
    expect(peek).toMatchObject({ ok: true, account_name: 'Owner', role: 'agent' });

    // Concurrent double-redeem: exactly ONE must win!
    const results = await Promise.allSettled([
      redeemInvitationByTokenHash(joiner1, 'hash-live'),
      redeemInvitationByTokenHash(joiner2, 'hash-live'),
    ]);
    const wins = results.filter((r) => r.status === 'fulfilled');
    const losses = results.filter((r) => r.status === 'rejected');
    expect(wins).toHaveLength(1);
    expect(losses).toHaveLength(1);

    expect(await peekInvitationByTokenHash('hash-live')).toEqual({ ok: false, reason: 'used' });
  });

  it('blocks redeeming an invite when caller already has domain data (409) and rolls back claim', async () => {
    const ownerId = newUuid();
    const joinerId = newUuid();
    const { account: team } = await ensurePersonalAccountForUser({
      userId: ownerId,
      email: 'owner@test.com',
      fullName: 'Owner',
    });
    const { account: personal } = await ensurePersonalAccountForUser({
      userId: joinerId,
      email: 'joiner@test.com',
      fullName: 'Joiner',
    });

    await ContactModel.create({
      accountId: personal._id,
      userId: joinerId,
      phone: '+15550009999',
    });
    await createInvitation(team._id, ownerId, {
      tokenHash: 'hash-conflict',
      role: 'viewer',
      label: null,
      expiresAt: new Date(Date.now() + 3600_000),
    });

    await expect(redeemInvitationByTokenHash(joinerId, 'hash-conflict')).rejects.toBeInstanceOf(
      AccountConflictError,
    );
    // Transaction rollback means invite stays UNUSED!
    const inv = await AccountInvitationModel.findOne({ tokenHash: 'hash-conflict' });
    expect(inv?.acceptedAt).toBeNull();
  });

  it('handles role change, member removal, leave, and ownership transfer cleanly', async () => {
    const ownerId = newUuid();
    const adminId = newUuid();
    const agentId = newUuid();
    const outsiderId = newUuid();

    const { account: team } = await ensurePersonalAccountForUser({
      userId: ownerId,
      email: 'owner@test.com',
      fullName: 'Owner',
    });
    const { profile: agentProfile } = await ensurePersonalAccountForUser({
      userId: agentId,
      email: 'agent@test.com',
      fullName: 'Agent',
    });
    await ensurePersonalAccountForUser({
      userId: adminId,
      email: 'admin@test.com',
      fullName: 'Admin',
    });
    await ensurePersonalAccountForUser({
      userId: outsiderId,
      email: 'outsider@test.com',
      fullName: 'Outsider',
    });

    // Bring agent & admin into team
    await createInvitation(team._id, ownerId, {
      tokenHash: 'h-agent',
      role: 'agent',
      label: null,
      expiresAt: new Date(Date.now() + 3600_000),
    });
    await createInvitation(team._id, ownerId, {
      tokenHash: 'h-admin',
      role: 'admin',
      label: null,
      expiresAt: new Date(Date.now() + 3600_000),
    });
    await redeemInvitationByTokenHash(agentId, 'h-agent');
    await redeemInvitationByTokenHash(adminId, 'h-admin');

    // Member visibility: admin+ sees email, agent sees null
    const adminView = await listAccountMembers(team._id, true);
    const agentView = await listAccountMembers(team._id, false);
    expect(adminView.every((m) => typeof m.email === 'string')).toBe(true);
    expect(agentView.every((m) => m.email === null)).toBe(true);

    // Role change guards
    await expect(setMemberRole(adminId, adminId, 'viewer')).rejects.toBeInstanceOf(
      AccountValidationError,
    );
    await expect(setMemberRole(adminId, ownerId, 'agent')).rejects.toBeInstanceOf(
      AccountValidationError,
    );
    await expect(setMemberRole(adminId, outsiderId, 'agent')).rejects.toBeInstanceOf(
      AccountForbiddenError,
    );
    await expect(setMemberRole(agentId, adminId, 'viewer')).rejects.toBeInstanceOf(
      AccountForbiddenError,
    );
    await setMemberRole(adminId, agentId, 'viewer');
    expect((await ProfileModel.findOne({ userId: agentId }))?.accountRole).toBe('viewer');

    // Attach assignments & notification to agent
    const contact = await ContactModel.create({
      accountId: team._id,
      userId: ownerId,
      phone: '+15551110000',
    });
    const conv = await ConversationModel.create({
      accountId: team._id,
      userId: ownerId,
      contactId: contact._id,
      assignedAgentId: agentId,
    });
    const pipe = await PipelineModel.create({ accountId: team._id, userId: ownerId, name: 'P' });
    const stage = await PipelineStageModel.create({
      accountId: team._id,
      pipelineId: pipe._id,
      name: 'S',
    });
    const deal = await DealModel.create({
      accountId: team._id,
      userId: ownerId,
      pipelineId: pipe._id,
      stageId: stage._id,
      assignedTo: agentProfile._id,
      title: 'D',
    });
    await AiConfigModel.create({
      accountId: team._id,
      provider: 'openai',
      model: 'gpt-4o-mini',
      apiKey: 'enc',
      handoffAgentId: agentId,
    });
    await NotificationModel.create({
      accountId: team._id,
      userId: agentId,
      title: 'Assigned',
    });

    // Owner cannot leave
    await expect(leaveAccount(ownerId)).rejects.toBeInstanceOf(AccountValidationError);

    // Agent leaves -> detached to personal account, assignments cleared, notifications removed
    const newPersonalId = await leaveAccount(agentId);
    expect(newPersonalId).not.toBe(team._id);
    expect((await ProfileModel.findOne({ userId: agentId }))?.accountRole).toBe('owner');
    expect((await ConversationModel.findById(conv._id))?.assignedAgentId).toBeNull();
    expect((await DealModel.findById(deal._id))?.assignedTo).toBeNull();
    expect((await AiConfigModel.findOne({ accountId: team._id }))?.handoffAgentId).toBeNull();
    expect(await NotificationModel.countDocuments({ accountId: team._id, userId: agentId })).toBe(0);

    // Non-owner cannot transfer ownership; owner transfers cleanly to admin
    await expect(transferAccountOwnership(adminId, ownerId)).rejects.toBeInstanceOf(
      AccountForbiddenError,
    );
    await expect(transferAccountOwnership(ownerId, outsiderId)).rejects.toBeInstanceOf(
      AccountForbiddenError,
    );
    await transferAccountOwnership(ownerId, adminId);
    expect((await AccountModel.findById(team._id))?.ownerUserId).toBe(adminId);
    expect((await ProfileModel.findOne({ userId: adminId }))?.accountRole).toBe('owner');
    expect((await ProfileModel.findOne({ userId: ownerId }))?.accountRole).toBe('admin');

    // New owner removes former owner
    const detachedId = await removeAccountMember(adminId, ownerId);
    expect((await ProfileModel.findOne({ userId: ownerId }))?.accountId).toBe(detachedId);
    expect((await ProfileModel.findOne({ userId: ownerId }))?.accountRole).toBe('owner');
  });

  it('updateProfileAllowListed and updateAccountSettings ignore forbidden privilege fields', async () => {
    const ownerId = newUuid();
    const { account } = await ensurePersonalAccountForUser({
      userId: ownerId,
      email: 'safe@test.com',
      fullName: 'Safe',
    });

    await updateProfileAllowListed(account._id, ownerId, {
      fullName: 'Updated Name',
      ...({ accountId: 'hacked', accountRole: 'viewer', role: 'superadmin' } as Record<
        string,
        unknown
      >),
    });
    const prof = await ProfileModel.findOne({ userId: ownerId });
    expect(prof?.fullName).toBe('Updated Name');
    expect(prof?.accountId).toBe(account._id);
    expect(prof?.accountRole).toBe('owner');
    expect(prof?.role).toBe('user');

    await updateAccountSettings(account._id, {
      name: 'Renamed',
      ...({ ownerUserId: 'hacked' } as Record<string, unknown>),
    });
    const acc = await AccountModel.findById(account._id);
    expect(acc?.name).toBe('Renamed');
    expect(acc?.ownerUserId).toBe(ownerId);
  });
});
