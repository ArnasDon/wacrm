import type { ClientSession } from 'mongoose';
import type { AccountMember } from '@/types';
import { hasMinRole, isAccountRole, type AccountRole } from '@/lib/auth/roles';
import { connectDb } from '../mongoose';
import { isMongoDuplicateKeyError, newUuid } from '../schema-helpers';
import { withTransaction } from '../transaction';
import {
  AccountModel,
  AiConfigModel,
  ConversationModel,
  DealModel,
  NotificationModel,
  ProfileModel,
  type IAccount,
  type IProfile,
} from '../models';
import {
  AccountForbiddenError,
  AccountUnauthorizedError,
  AccountValidationError,
} from './account-errors';
import { assertAccountId } from './integrity';

export interface AccountSummary {
  id: string;
  name: string;
  defaultCurrency: string;
  replyTargetMinutes: number;
}

export interface ProfileSummary {
  id: string;
  user_id: string;
  full_name: string;
  email: string;
  avatar_url: string | null;
  role: string;
  beta_features: string[];
  account_id: string;
  account_role: AccountRole;
  created_at: string;
  updated_at: string;
}

export interface AccountContextRow {
  userId: string;
  accountId: string;
  role: AccountRole;
  account: { id: string; name: string };
  profile: ProfileSummary;
}

export function toProfileSummary(p: IProfile): ProfileSummary {
  return {
    id: p._id,
    user_id: p.userId,
    full_name: p.fullName ?? '',
    email: p.email,
    avatar_url: p.avatarUrl ?? null,
    role: p.role,
    beta_features: p.betaFeatures ?? [],
    account_id: p.accountId,
    account_role: p.accountRole,
    created_at: p.createdAt.toISOString(),
    updated_at: p.updatedAt.toISOString(),
  };
}

/**
 * Retry-safe signup bootstrap (replaces handle_new_user trigger from migration 017).
 * Named exception to Invariant #3: runs before a user has an accountId.
 *
 * If the user already has a profile (e.g. a previous attempt committed before a hook error),
 * returns the existing profile + account without creating duplicates.
 */
export async function ensurePersonalAccountForUser(input: {
  userId: string;
  email: string;
  fullName?: string | null;
}): Promise<{ account: IAccount; profile: IProfile }> {
  const fullName = (input.fullName ?? '').trim();
  const accountName = fullName || input.email || 'My account';

  try {
    return await withTransaction(async (session) => {
      const existingProfile = await ProfileModel.findOne({ userId: input.userId }).session(session);
      if (existingProfile) {
        const existingAccount = await AccountModel.findById(existingProfile.accountId).session(session);
        if (existingAccount) return { account: existingAccount, profile: existingProfile };
      }

      const existingOwned = await AccountModel.findOne({ ownerUserId: input.userId }).session(session);
      const account =
        existingOwned ??
        (
          await AccountModel.create(
            [{ _id: newUuid(), name: accountName, ownerUserId: input.userId }],
            { session },
          )
        )[0];

      const [profile] = await ProfileModel.create(
        [
          {
            _id: newUuid(),
            userId: input.userId,
            fullName,
            email: input.email,
            accountId: account._id,
            accountRole: 'owner',
          },
        ],
        { session },
      );

      return { account, profile };
    });
  } catch (err) {
    // Concurrent retry race: re-read the winning transaction's rows.
    if (isMongoDuplicateKeyError(err)) {
      await connectDb();
      const profile = await ProfileModel.findOne({ userId: input.userId });
      if (profile) {
        const account = await AccountModel.findById(profile.accountId);
        if (account) return { account, profile };
      }
    }
    throw err;
  }
}

/**
 * Load caller's profile + account by verified auth userId.
 * Named exception to Invariant #3: used to resolve accountId from session.
 */
export async function getAccountContextByUserId(userId: string): Promise<AccountContextRow | null> {
  await connectDb();
  const profile = await ProfileModel.findOne({ userId }).lean();
  if (!profile || !profile.accountId || !isAccountRole(profile.accountRole)) {
    return null;
  }
  const account = await AccountModel.findOne({ _id: profile.accountId })
    .select('_id name')
    .lean();
  if (!account) return null;

  return {
    userId,
    accountId: profile.accountId,
    role: profile.accountRole,
    account: { id: account._id, name: account.name },
    profile: toProfileSummary(profile),
  };
}

/** Named exception to Invariant #3: resolves caller's accountId from verified userId. */
export async function resolveUserAccountId(userId: string): Promise<string | null> {
  await connectDb();
  const profile = await ProfileModel.findOne({ userId }).select('accountId').lean();
  return profile?.accountId ?? null;
}

export async function getAccountDefaultCurrency(accountId: string): Promise<string> {
  await connectDb();
  const acc = await AccountModel.findOne({ _id: accountId }).select('defaultCurrency').lean();
  return acc?.defaultCurrency ?? 'USD';
}

/**
 * Explicit allow-list account update (prevents modifying ownerUserId or _id).
 */
export async function updateAccountSettings(
  accountId: string,
  patch: {
    name?: string;
    defaultCurrency?: string;
    replyTargetMinutes?: number;
  },
): Promise<{ id: string; name: string; defaultCurrency: string; replyTargetMinutes: number } | null> {
  assertAccountId(accountId);
  await connectDb();

  const update: Record<string, unknown> = {};
  if (patch.name !== undefined) update.name = patch.name;
  if (patch.defaultCurrency !== undefined) update.defaultCurrency = patch.defaultCurrency;
  if (patch.replyTargetMinutes !== undefined) update.replyTargetMinutes = patch.replyTargetMinutes;

  if (Object.keys(update).length === 0) {
    const existing = await AccountModel.findOne({ _id: accountId })
      .select('_id name defaultCurrency replyTargetMinutes')
      .lean();
    if (!existing) return null;
    return {
      id: existing._id,
      name: existing.name,
      defaultCurrency: existing.defaultCurrency,
      replyTargetMinutes: existing.replyTargetMinutes,
    };
  }

  const updated = await AccountModel.findOneAndUpdate(
    { _id: accountId },
    { $set: update },
    { returnDocument: 'after', runValidators: true },
  )
    .select('_id name defaultCurrency replyTargetMinutes')
    .lean();

  if (!updated) return null;
  return {
    id: updated._id,
    name: updated.name,
    defaultCurrency: updated.defaultCurrency,
    replyTargetMinutes: updated.replyTargetMinutes,
  };
}

/**
 * Explicit allow-list profile update (Invariant #4: users cannot mutate accountId, accountRole, or role).
 */
export async function updateProfileAllowListed(
  accountId: string,
  userId: string,
  patch: {
    fullName?: string;
    avatarUrl?: string | null;
    betaFeatures?: string[];
  },
): Promise<ProfileSummary | null> {
  assertAccountId(accountId);
  await connectDb();

  const update: Record<string, unknown> = {};
  if (patch.fullName !== undefined) update.fullName = patch.fullName;
  if (patch.avatarUrl !== undefined) update.avatarUrl = patch.avatarUrl;
  if (patch.betaFeatures !== undefined) update.betaFeatures = patch.betaFeatures;

  const updated = await ProfileModel.findOneAndUpdate(
    { userId, accountId },
    { $set: update },
    { returnDocument: 'after', runValidators: true },
  ).lean();

  return updated ? toProfileSummary(updated) : null;
}

/**
 * Sync profile email after verified Better Auth email change.
 * Named exception to Invariant #3: scoped to verified userId.
 */
export async function syncProfileEmail(userId: string, email: string): Promise<void> {
  await connectDb();
  await ProfileModel.updateOne({ userId }, { $set: { email } });
}

export async function listAccountMembers(
  accountId: string,
  includeEmails: boolean,
): Promise<AccountMember[]> {
  assertAccountId(accountId);
  await connectDb();

  const rows = await ProfileModel.find({ accountId })
    .select('userId fullName email avatarUrl accountRole createdAt')
    .sort({ createdAt: 1 })
    .lean();

  return rows.flatMap((row) => {
    if (!isAccountRole(row.accountRole)) return [];
    return [
      {
        user_id: row.userId,
        full_name: row.fullName ?? '',
        email: includeEmails ? row.email : null,
        avatar_url: row.avatarUrl ?? null,
        role: row.accountRole,
        joined_at: row.createdAt.toISOString(),
      },
    ];
  });
}

/**
 * Internal helper mirroring public.detach_member_to_personal_account (migration 061).
 */
async function detachMemberToPersonalAccount(
  userId: string,
  accountId: string,
  session: ClientSession,
): Promise<string> {
  const profile = await ProfileModel.findOne({ userId, accountId }).session(session);
  if (!profile) {
    throw new AccountValidationError('Target user is not a member of this account');
  }

  const accountName = profile.fullName?.trim() || profile.email || 'My account';
  const [newAccount] = await AccountModel.create(
    [{ _id: newUuid(), name: accountName, ownerUserId: userId }],
    { session },
  );

  await ProfileModel.updateOne(
    { _id: profile._id, accountId },
    { $set: { accountId: newAccount._id, accountRole: 'owner' } },
    { session },
  );

  await Promise.all([
    ConversationModel.updateMany(
      { accountId, assignedAgentId: userId },
      { $set: { assignedAgentId: null } },
      { session },
    ),
    DealModel.updateMany(
      { accountId, assignedTo: profile._id },
      { $set: { assignedTo: null } },
      { session },
    ),
    AiConfigModel.updateMany(
      { accountId, handoffAgentId: userId },
      { $set: { handoffAgentId: null } },
      { session },
    ),
    NotificationModel.deleteMany({ accountId, userId }, { session }),
  ]);

  return newAccount._id;
}

/**
 * Change a member's role (mirrors set_member_role RPC from migrations 018 / 047).
 */
export async function setMemberRole(
  callerUserId: string,
  targetUserId: string,
  newRole: AccountRole,
): Promise<void> {
  if (!callerUserId) throw new AccountUnauthorizedError('Unauthorized');
  if (newRole === 'owner') {
    throw new AccountValidationError('Use ownership transfer to assign the owner role');
  }

  await withTransaction(async (session) => {
    const caller = await ProfileModel.findOne({ userId: callerUserId }).session(session);
    if (!caller?.accountId) throw new AccountForbiddenError('Caller has no account');
    if (!hasMinRole(caller.accountRole, 'admin')) {
      throw new AccountForbiddenError('This action requires the admin role or higher');
    }
    if (targetUserId === callerUserId) {
      throw new AccountValidationError('Cannot change your own role');
    }

    const target = await ProfileModel.findOne({ userId: targetUserId }).session(session);
    if (!target) throw new AccountValidationError('Target user not found');
    if (target.accountId !== caller.accountId) {
      throw new AccountForbiddenError('Target user is not a member of your account');
    }
    if (target.accountRole === 'owner') {
      throw new AccountValidationError('Cannot change the role of the account owner');
    }

    const updated = await ProfileModel.findOneAndUpdate(
      {
        _id: target._id,
        accountId: caller.accountId,
        accountRole: { $ne: 'owner' },
      },
      { $set: { accountRole: newRole } },
      { session, returnDocument: 'after' },
    );
    if (!updated) {
      throw new AccountValidationError('Target role could not be updated');
    }
  });
}

/**
 * Remove a member from caller's account and detach them into a fresh personal account
 * (mirrors remove_account_member RPC from migration 061).
 */
export async function removeAccountMember(
  callerUserId: string,
  targetUserId: string,
): Promise<string> {
  if (!callerUserId) throw new AccountUnauthorizedError('Unauthorized');

  return withTransaction(async (session) => {
    const caller = await ProfileModel.findOne({ userId: callerUserId }).session(session);
    if (!caller?.accountId) throw new AccountForbiddenError('Caller has no account');
    if (!hasMinRole(caller.accountRole, 'admin')) {
      throw new AccountForbiddenError('This action requires the admin role or higher');
    }
    if (targetUserId === callerUserId) {
      throw new AccountValidationError(
        'Cannot remove yourself; transfer ownership or leave the account instead',
      );
    }

    const target = await ProfileModel.findOne({ userId: targetUserId }).session(session);
    if (!target) throw new AccountValidationError('Target user not found');
    if (target.accountId !== caller.accountId) {
      throw new AccountForbiddenError('Target user is not a member of your account');
    }
    if (target.accountRole === 'owner') {
      throw new AccountValidationError('Cannot remove the account owner; transfer ownership first');
    }

    return detachMemberToPersonalAccount(targetUserId, caller.accountId, session);
  });
}

/**
 * Current non-owner member leaves the account and gets a fresh personal account
 * (mirrors leave_account RPC from migration 061).
 */
export async function leaveAccount(callerUserId: string): Promise<string> {
  if (!callerUserId) throw new AccountUnauthorizedError('Unauthorized');

  return withTransaction(async (session) => {
    const caller = await ProfileModel.findOne({ userId: callerUserId }).session(session);
    if (!caller?.accountId) throw new AccountForbiddenError('Caller has no account');
    if (caller.accountRole === 'owner') {
      throw new AccountValidationError(
        'The account owner cannot leave; transfer ownership first',
      );
    }

    return detachMemberToPersonalAccount(callerUserId, caller.accountId, session);
  });
}

/**
 * Atomically transfer account ownership (mirrors transfer_account_ownership RPC from migrations 018 / 047).
 */
export async function transferAccountOwnership(
  callerUserId: string,
  newOwnerUserId: string,
): Promise<void> {
  if (!callerUserId) throw new AccountUnauthorizedError('Unauthorized');
  if (callerUserId === newOwnerUserId) {
    throw new AccountValidationError('You are already the owner of this account');
  }

  await withTransaction(async (session) => {
    const caller = await ProfileModel.findOne({ userId: callerUserId }).session(session);
    if (!caller?.accountId) throw new AccountForbiddenError('Caller has no account');
    if (caller.accountRole !== 'owner') {
      throw new AccountForbiddenError('Only the account owner can transfer ownership');
    }

    const target = await ProfileModel.findOne({ userId: newOwnerUserId }).session(session);
    if (!target) throw new AccountValidationError('Target user not found');
    if (target.accountId !== caller.accountId) {
      throw new AccountForbiddenError('Target user is not a member of your account');
    }

    const account = await AccountModel.findOneAndUpdate(
      { _id: caller.accountId, ownerUserId: callerUserId },
      // Temporarily park ownerUserId to satisfy unique index during atomic swap inside txn
      { $set: { ownerUserId: newOwnerUserId } },
      { session, returnDocument: 'after' },
    );
    if (!account) {
      throw new AccountForbiddenError('Only the account owner can transfer ownership');
    }

    await ProfileModel.updateOne(
      { _id: caller._id, accountId: caller.accountId },
      { $set: { accountRole: 'admin' } },
      { session },
    );
    await ProfileModel.updateOne(
      { _id: target._id, accountId: caller.accountId },
      { $set: { accountRole: 'owner' } },
      { session },
    );
  });
}
