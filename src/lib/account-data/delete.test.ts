import { describe, expect, it } from "vitest";

import {
  AccountRowsDeletionError,
  AuthUserDeletionError,
  deleteAccount,
  deletionStoragePrefixes,
  type AccountDeletionAudit,
  type AccountDeletionDeps,
} from "./delete";
import { confirmationMatches } from "./confirmation";
import type { StoragePrefix } from "@/lib/storage/account-objects";

const target = { accountId: "acc-a", ownerUserId: "user-a" };

function recordingDeps(overrides: Partial<AccountDeletionDeps> = {}) {
  const calls: string[] = [];
  const audits: AccountDeletionAudit[] = [];
  const deps: AccountDeletionDeps = {
    async deleteAccountRows(t) {
      calls.push(`rows:${t.accountId}:${t.ownerUserId}`);
      return { detachedMembers: 2 };
    },
    async removeStoragePrefix(prefix: StoragePrefix) {
      calls.push(`storage:${prefix.bucket}:${prefix.prefix}`);
      return 3;
    },
    async deleteAuthUser(userId) {
      calls.push(`auth:${userId}`);
    },
    audit(event) {
      audits.push(event);
    },
    ...overrides,
  };
  return { deps, calls, audits };
}

describe("deleteAccount", () => {
  it("deletes rows, then storage, then the owner's login", async () => {
    const { deps, calls, audits } = recordingDeps();
    const result = await deleteAccount(target, deps);
    expect(result).toEqual({
      ok: true,
      detachedMembers: 2,
      storageObjectsRemoved: 12,
      storagePrefixesFailed: 0,
    });
    expect(calls).toEqual([
      "rows:acc-a:user-a",
      "storage:chat-media:account-acc-a",
      "storage:flow-media:account-acc-a",
      "storage:avatars:user-a",
      "storage:flow-media:user-a",
      "auth:user-a",
    ]);
    expect(audits).toEqual([
      {
        event: "account.deleted",
        account_id: "acc-a",
        detached_members: 2,
        storage_objects_removed: 12,
        storage_prefixes_failed: 0,
      },
    ]);
  });

  it("stops before touching storage or auth when the row deletion fails", async () => {
    const { deps, calls, audits } = recordingDeps({
      async deleteAccountRows() {
        throw new AccountRowsDeletionError("42501");
      },
    });
    const result = await deleteAccount(target, deps);
    expect(result).toEqual({ ok: false, stage: "rows" });
    expect(calls).toEqual([]);
    expect(audits).toEqual([
      { event: "account.delete_failed", account_id: "acc-a", stage: "rows", error_code: "42501" },
    ]);
  });

  it("still deletes the login when one storage prefix fails", async () => {
    const { deps, calls, audits } = recordingDeps({
      async removeStoragePrefix(prefix) {
        if (prefix.bucket === "avatars") throw new Error("storage down");
        return 1;
      },
    });
    const result = await deleteAccount(target, deps);
    expect(result).toMatchObject({ ok: true, storageObjectsRemoved: 3, storagePrefixesFailed: 1 });
    expect(calls.at(-1)).toBe("auth:user-a");
    expect(audits[0]).toMatchObject({ event: "account.deleted", storage_prefixes_failed: 1 });
  });

  it("reports a failed login deletion", async () => {
    const { deps, audits } = recordingDeps({
      async deleteAuthUser() {
        throw new AuthUserDeletionError("unexpected_failure");
      },
    });
    const result = await deleteAccount(target, deps);
    expect(result).toEqual({ ok: false, stage: "auth_user" });
    expect(audits[0]).toMatchObject({
      event: "account.delete_failed",
      stage: "auth_user",
      error_code: "unexpected_failure",
    });
  });

  it("writes audit lines without names, emails or phone numbers", async () => {
    const { deps, audits } = recordingDeps();
    await deleteAccount(target, deps);
    expect(Object.keys(audits[0]).sort()).toEqual([
      "account_id",
      "detached_members",
      "event",
      "storage_objects_removed",
      "storage_prefixes_failed",
    ]);
  });
});

describe("deletionStoragePrefixes", () => {
  it("covers only the account folder and the owner's own folders", () => {
    expect(deletionStoragePrefixes(target)).toEqual([
      { bucket: "chat-media", prefix: "account-acc-a" },
      { bucket: "flow-media", prefix: "account-acc-a" },
      { bucket: "avatars", prefix: "user-a" },
      { bucket: "flow-media", prefix: "user-a" },
    ]);
  });
});

describe("confirmationMatches", () => {
  it("accepts the exact account name, ignoring surrounding spaces", () => {
    expect(confirmationMatches("Acme Ltd", "Acme Ltd")).toBe(true);
    expect(confirmationMatches("  Acme Ltd ", "Acme Ltd")).toBe(true);
  });

  it("refuses a different, partial or differently cased name", () => {
    expect(confirmationMatches("Acme", "Acme Ltd")).toBe(false);
    expect(confirmationMatches("acme ltd", "Acme Ltd")).toBe(false);
    expect(confirmationMatches("Other Co", "Acme Ltd")).toBe(false);
  });

  it("refuses non-strings and an empty account name", () => {
    expect(confirmationMatches(undefined, "Acme Ltd")).toBe(false);
    expect(confirmationMatches(42, "Acme Ltd")).toBe(false);
    expect(confirmationMatches("", "")).toBe(false);
    expect(confirmationMatches("  ", "  ")).toBe(false);
  });
});
