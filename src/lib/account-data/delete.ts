import { supabaseAdmin } from "@/lib/flows/admin-client";
import {
  accountMediaPrefixes,
  removeObjectsUnder,
  userMediaPrefixes,
  type StoragePrefix,
} from "@/lib/storage/account-objects";

export interface AccountDeletionTarget {
  accountId: string;
  ownerUserId: string;
}

export interface AccountDeletionDeps {
  deleteAccountRows(target: AccountDeletionTarget): Promise<{ detachedMembers: number }>;
  removeStoragePrefix(prefix: StoragePrefix): Promise<number>;
  deleteAuthUser(userId: string): Promise<void>;
  audit(event: AccountDeletionAudit): void;
}

export interface AccountDeletionAudit {
  event: "account.deleted" | "account.delete_failed";
  account_id: string;
  stage?: AccountDeletionStage;
  error_code?: string;
  detached_members?: number;
  storage_objects_removed?: number;
  storage_prefixes_failed?: number;
}

export type AccountDeletionStage = "rows" | "auth_user";

export type AccountDeletionResult =
  | { ok: true; detachedMembers: number; storageObjectsRemoved: number; storagePrefixesFailed: number }
  | { ok: false; stage: AccountDeletionStage };

export class AccountRowsDeletionError extends Error {
  constructor(readonly code: string | undefined) {
    super("account rows deletion failed");
    this.name = "AccountRowsDeletionError";
  }
}

export class AuthUserDeletionError extends Error {
  constructor(readonly code: string | undefined) {
    super("auth user deletion failed");
    this.name = "AuthUserDeletionError";
  }
}

export function deletionStoragePrefixes({ accountId, ownerUserId }: AccountDeletionTarget): StoragePrefix[] {
  return [...accountMediaPrefixes(accountId), ...userMediaPrefixes(ownerUserId)];
}

function errorCode(err: unknown): string | undefined {
  if (err instanceof AccountRowsDeletionError || err instanceof AuthUserDeletionError) return err.code;
  return undefined;
}

export async function deleteAccount(
  target: AccountDeletionTarget,
  deps: AccountDeletionDeps,
): Promise<AccountDeletionResult> {
  let detachedMembers: number;
  try {
    ({ detachedMembers } = await deps.deleteAccountRows(target));
  } catch (err) {
    deps.audit({
      event: "account.delete_failed",
      account_id: target.accountId,
      stage: "rows",
      error_code: errorCode(err),
    });
    return { ok: false, stage: "rows" };
  }

  let storageObjectsRemoved = 0;
  let storagePrefixesFailed = 0;
  for (const prefix of deletionStoragePrefixes(target)) {
    try {
      storageObjectsRemoved += await deps.removeStoragePrefix(prefix);
    } catch {
      storagePrefixesFailed += 1;
    }
  }

  try {
    await deps.deleteAuthUser(target.ownerUserId);
  } catch (err) {
    deps.audit({
      event: "account.delete_failed",
      account_id: target.accountId,
      stage: "auth_user",
      error_code: errorCode(err),
      detached_members: detachedMembers,
      storage_objects_removed: storageObjectsRemoved,
      storage_prefixes_failed: storagePrefixesFailed,
    });
    return { ok: false, stage: "auth_user" };
  }

  deps.audit({
    event: "account.deleted",
    account_id: target.accountId,
    detached_members: detachedMembers,
    storage_objects_removed: storageObjectsRemoved,
    storage_prefixes_failed: storagePrefixesFailed,
  });
  return { ok: true, detachedMembers, storageObjectsRemoved, storagePrefixesFailed };
}

function parseDetachedCount(data: unknown): number {
  return typeof data === "number" && Number.isInteger(data) && data >= 0 ? data : 0;
}

export function adminAccountDeletionDeps(): AccountDeletionDeps {
  const admin = supabaseAdmin();
  return {
    async deleteAccountRows({ accountId, ownerUserId }) {
      const { data, error } = await admin.rpc("delete_account", {
        p_account_id: accountId,
        p_owner_user_id: ownerUserId,
      });
      if (error) throw new AccountRowsDeletionError(error.code);
      return { detachedMembers: parseDetachedCount(data) };
    },
    removeStoragePrefix(prefix) {
      return removeObjectsUnder(admin.storage, prefix);
    },
    async deleteAuthUser(userId) {
      const { error } = await admin.auth.admin.deleteUser(userId);
      if (error) throw new AuthUserDeletionError(error.code);
    },
    audit(event) {
      console.info("[account.delete]", JSON.stringify(event));
    },
  };
}
