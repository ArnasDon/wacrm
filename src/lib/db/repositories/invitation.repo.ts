import type { InviteRole } from '../schema-helpers';
import { connectDb } from '../mongoose';
import { newUuid } from '../schema-helpers';
import { withTransaction } from '../transaction';
import {
  AccountInvitationModel,
  AccountModel,
  AiConfigModel,
  AiKnowledgeChunkModel,
  AiKnowledgeDocumentModel,
  AiUsageLogModel,
  ApiKeyModel,
  AutomationLogModel,
  AutomationModel,
  AutomationPendingExecutionModel,
  BroadcastModel,
  ContactModel,
  ContactNoteModel,
  ConversationModel,
  CustomFieldModel,
  DealModel,
  FlowModel,
  FlowRunModel,
  MessageTemplateModel,
  NotificationModel,
  PipelineModel,
  ProfileModel,
  QuickReplyModel,
  TagModel,
  WebhookEndpointModel,
  WhatsappConfigModel,
} from '../models';
import {
  AccountConflictError,
  AccountForbiddenError,
  AccountUnauthorizedError,
  AccountValidationError,
} from './account-errors';
import { assertAccountId } from './integrity';

export interface InvitationRow {
  id: string;
  role: InviteRole;
  label: string | null;
  created_by_user_id: string | null;
  created_at: string;
  expires_at: string;
  accepted_at: string | null;
  accepted_by_user_id: string | null;
}

export type PeekInvitationResult =
  | { ok: true; account_name: string | null; role: InviteRole; expires_at: string }
  | { ok: false; reason: 'not_found' | 'used' | 'expired' };

export async function listPendingInvitations(accountId: string): Promise<InvitationRow[]> {
  assertAccountId(accountId);
  await connectDb();
  const now = new Date();
  const rows = await AccountInvitationModel.find({
    accountId,
    acceptedAt: null,
    expiresAt: { $gt: now },
  })
    .sort({ createdAt: -1 })
    .lean();

  return rows.map((inv) => ({
    id: inv._id,
    role: inv.role,
    label: inv.label ?? null,
    created_by_user_id: inv.createdByUserId ?? null,
    created_at: inv.createdAt.toISOString(),
    expires_at: inv.expiresAt.toISOString(),
    accepted_at: inv.acceptedAt ? inv.acceptedAt.toISOString() : null,
    accepted_by_user_id: inv.acceptedByUserId ?? null,
  }));
}

export async function createInvitation(
  accountId: string,
  createdByUserId: string,
  input: {
    tokenHash: string;
    role: InviteRole;
    label: string | null;
    expiresAt: Date;
  },
): Promise<{ id: string; role: InviteRole; label: string | null; expires_at: string; created_at: string }> {
  assertAccountId(accountId);
  await connectDb();

  const inv = await AccountInvitationModel.create({
    _id: newUuid(),
    accountId,
    tokenHash: input.tokenHash,
    role: input.role,
    createdByUserId,
    label: input.label,
    expiresAt: input.expiresAt,
  });

  return {
    id: inv._id,
    role: inv.role,
    label: inv.label ?? null,
    expires_at: inv.expiresAt.toISOString(),
    created_at: inv.createdAt.toISOString(),
  };
}

export async function revokeInvitation(accountId: string, invitationId: string): Promise<boolean> {
  assertAccountId(accountId);
  await connectDb();
  const res = await AccountInvitationModel.deleteOne({ _id: invitationId, accountId });
  return res.deletedCount === 1;
}

/**
 * Named exception to Invariant #3: public unauthenticated invite lookup by SHA-256 token hash.
 * Mirrors public.peek_invitation (migration 019) — returns only fixed-shape metadata.
 */
export async function peekInvitationByTokenHash(tokenHash: string): Promise<PeekInvitationResult> {
  await connectDb();
  const inv = await AccountInvitationModel.findOne({ tokenHash }).lean();
  if (!inv) return { ok: false, reason: 'not_found' };
  if (inv.acceptedAt !== null) return { ok: false, reason: 'used' };
  if (inv.expiresAt.getTime() <= Date.now()) return { ok: false, reason: 'expired' };

  const account = await AccountModel.findById(inv.accountId).select('name').lean();
  return {
    ok: true,
    account_name: account?.name ?? null,
    role: inv.role,
    expires_at: inv.expiresAt.toISOString(),
  };
}

/**
 * Named exception to Invariant #3: redeems an invitation across accounts using its hashed token.
 * Mirrors public.redeem_invitation (migration 047) with atomic guarded claim inside a transaction
 * so concurrent redeems of the same token can NEVER both succeed.
 */
export async function redeemInvitationByTokenHash(
  callerUserId: string,
  tokenHash: string,
): Promise<string> {
  if (!callerUserId) throw new AccountUnauthorizedError('Unauthorized');

  return withTransaction(async (session) => {
    const now = new Date();
    const existing = await AccountInvitationModel.findOne({ tokenHash }).session(session);
    if (!existing) throw new AccountValidationError('Invitation not found');
    if (existing.acceptedAt !== null) {
      throw new AccountValidationError('Invitation has already been redeemed');
    }
    if (existing.expiresAt.getTime() <= now.getTime()) {
      throw new AccountValidationError('Invitation has expired');
    }

    // Atomic conditional claim — concurrent transactions contend on this document.
    const claimed = await AccountInvitationModel.findOneAndUpdate(
      { _id: existing._id, acceptedAt: null, expiresAt: { $gt: now } },
      { $set: { acceptedAt: now, acceptedByUserId: callerUserId } },
      { session, returnDocument: 'after' },
    );
    if (!claimed) {
      throw new AccountValidationError('Invitation has already been redeemed');
    }

    const profile = await ProfileModel.findOne({ userId: callerUserId }).session(session);
    if (!profile?.accountId) {
      throw new AccountForbiddenError('Caller has no profile');
    }
    const oldAccount = await AccountModel.findById(profile.accountId).session(session);
    if (!oldAccount) {
      throw new AccountForbiddenError('Caller has no account');
    }

    if (oldAccount._id === claimed.accountId) {
      throw new AccountConflictError('You are already a member of this account');
    }
    if (oldAccount.ownerUserId !== callerUserId) {
      throw new AccountConflictError(
        'You are already in a shared account; sign up with a different email to join this one',
      );
    }

    const otherMember = await ProfileModel.exists({
      accountId: oldAccount._id,
      userId: { $ne: callerUserId },
    }).session(session);
    if (otherMember) {
      throw new AccountConflictError(
        'Your account has other members; remove them or transfer ownership before joining another account',
      );
    }

    // Check all 23 domain collections for any existing data before removing the personal account.
    const filter = { accountId: oldAccount._id };
    const checks = await Promise.all([
      ContactModel.exists(filter).session(session),
      ConversationModel.exists(filter).session(session),
      BroadcastModel.exists(filter).session(session),
      AutomationModel.exists(filter).session(session),
      AutomationLogModel.exists(filter).session(session),
      AutomationPendingExecutionModel.exists(filter).session(session),
      FlowModel.exists(filter).session(session),
      FlowRunModel.exists(filter).session(session),
      PipelineModel.exists(filter).session(session),
      DealModel.exists(filter).session(session),
      MessageTemplateModel.exists(filter).session(session),
      TagModel.exists(filter).session(session),
      CustomFieldModel.exists(filter).session(session),
      ContactNoteModel.exists(filter).session(session),
      WhatsappConfigModel.exists(filter).session(session),
      ApiKeyModel.exists(filter).session(session),
      WebhookEndpointModel.exists(filter).session(session),
      QuickReplyModel.exists(filter).session(session),
      NotificationModel.exists(filter).session(session),
      AiConfigModel.exists(filter).session(session),
      AiKnowledgeDocumentModel.exists(filter).session(session),
      AiKnowledgeChunkModel.exists(filter).session(session),
      AiUsageLogModel.exists(filter).session(session),
    ]);
    if (checks.some(Boolean)) {
      throw new AccountConflictError(
        'Your account already contains data; sign up with a different email to join this one',
      );
    }

    await ProfileModel.updateOne(
      { _id: profile._id },
      { $set: { accountId: claimed.accountId, accountRole: claimed.role } },
      { session },
    );

    await AccountModel.deleteOne({ _id: oldAccount._id }, { session });

    return claimed.accountId;
  });
}
