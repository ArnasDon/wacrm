// ============================================================
// Account role helpers — pure, unit-testable, no I/O.
//
// Mirrors the `account_role_enum` Postgres type from migration
// 017_account_sharing.sql. The hierarchy is intentionally a flat
// ordinal (owner=5 … viewer=1) — it matches the same CASE
// expression the `is_account_member(account_id, min_role)` SQL
// helper uses, so server-side TypeScript guards and database-side
// RLS speak the same language.
//
// Predicates (`canManageMembers`, `canEditSettings`, …) are the
// single source of truth for "what can this role do?" — both
// API route guards and UI gates should call them rather than
// open-coding their own role checks. That keeps role-policy
// changes a one-file diff.
// ============================================================

export type AccountRole = "owner" | "admin" | "supervisor" | "agent" | "viewer";

/** Ordered list of every valid role, lowest privilege first. */
export const ACCOUNT_ROLES: readonly AccountRole[] = [
  "viewer",
  "agent",
  "supervisor",
  "admin",
  "owner",
] as const;

/**
 * The roles a human can pick in the UI when inviting a teammate or
 * changing someone's role.
 *
 * Deliberately a subset of `ACCOUNT_ROLES`, not a replacement for it:
 *   - `owner` was never assignable (ownership moves through transfer).
 *   - `viewer` is hidden from the pickers by product decision, but the
 *     role itself stays fully alive — the enum, `is_account_member`,
 *     every RLS policy, and `ROLE_META` all still know it. Accounts
 *     that already have a viewer keep working, and their row still
 *     renders and can still be changed; the role just can't be handed
 *     out to anyone new.
 *
 * Do NOT use this for authorisation checks — it is a UI affordance
 * list. Permission questions go through the predicates below.
 */
export const ASSIGNABLE_ROLES: readonly AccountRole[] = ["agent", "supervisor", "admin"] as const;

/**
 * Numeric rank of a role. Higher = more privileged. Mirrors the
 * CASE expression in `is_account_member` so JS/SQL stay aligned.
 */
export function roleRank(role: AccountRole): number {
  switch (role) {
    case "owner":
      return 5;
    case "admin":
      return 4;
    case "supervisor":
      return 3;
    case "agent":
      return 2;
    case "viewer":
      return 1;
  }
}

/**
 * True iff `role` is at least as privileged as `min`. Use this
 * for any "user has at least admin" / "at least agent" checks.
 */
export function hasMinRole(role: AccountRole, min: AccountRole): boolean {
  return roleRank(role) >= roleRank(min);
}

/** Type-narrow an unknown string into a valid `AccountRole`. */
export function isAccountRole(value: unknown): value is AccountRole {
  return (
    typeof value === "string" &&
    (ACCOUNT_ROLES as readonly string[]).includes(value)
  );
}

// ============================================================
// Capability predicates
//
// Every UI gate and API route guard should call one of these
// instead of comparing role strings inline. Adding a capability
// = one new predicate here + one call site change per consumer.
// ============================================================

/** Owner / admin: invite, remove, change roles. */
export function canManageMembers(role: AccountRole): boolean {
  return hasMinRole(role, "admin");
}

/**
 * Owner / admin: edit account-wide settings (WhatsApp config,
 * message templates, pipelines, tags, custom fields, account
 * name). Excludes per-user settings like avatar or own password.
 */
export function canEditSettings(role: AccountRole): boolean {
  return hasMinRole(role, "admin");
}

/**
 * Owner / admin / agent: write operational data — send messages,
 * create contacts, move deals, edit automations. Viewers are
 * read-only.
 */
export function canSendMessages(role: AccountRole): boolean {
  return hasMinRole(role, "agent");
}

/**
 * Owner / admin: create, send and delete broadcasts. One campaign
 * reaches the whole audience at once, so it is not day-to-day sending.
 *
 * Mirrored by POST /api/whatsapp/broadcast and by the RLS policies of
 * `broadcasts` and `broadcast_recipients` (migration 072).
 */
export function canLaunchBroadcasts(role: AccountRole): boolean {
  return hasMinRole(role, "admin");
}

/**
 * Viewer: read-only across everything. Provided as a positive
 * predicate so UI gates read naturally (`if (canViewOnly(role))`
 * shows the "Read-only" tooltip without inverting `canSendMessages`).
 */
export function canViewOnly(role: AccountRole): boolean {
  return role === "viewer";
}

/** Owner only: irreversible destructive operations. */
export function canDeleteAccount(role: AccountRole): boolean {
  return role === "owner";
}

/** Owner only: hand the account to another member. */
export function canTransferOwnership(role: AccountRole): boolean {
  return role === "owner";
}

/**
 * Owner only: delete a conversation. Irreversible, and it takes the
 * whole message history (and its stored attachments) with it, so it
 * sits with the other destructive operations rather than with the
 * day-to-day inbox actions agents perform.
 *
 * Mirrored by the `conversations_delete` RLS policy (migration 045) —
 * the dashboard writes to PostgREST directly, so this predicate alone
 * would gate the button but not the operation.
 */
export function canDeleteConversation(role: AccountRole): boolean {
  return role === "owner";
}

/**
 * Owner only: the five settings sections that control WHO can reach
 * the account and WHAT it's connected to, rather than day-to-day
 * workspace config: Brand, WhatsApp connection, Ad accounts, Team
 * members, API keys. Narrower than `canEditSettings` (admin+) on
 * purpose — for an agency running one deployment per several client
 * accounts, the agency holds `owner` and the client's own staff hold
 * `admin`; these five are exactly the surfaces where an admin
 * shouldn't be able to swap credentials or add/remove teammates out
 * from under the agency.
 *
 * Mirrored server-side by migration 047: RLS on api_keys, ad_accounts,
 * whatsapp_config, and account_invitations now requires owner (not
 * admin+); accounts.brand_name/logo_url lose their UPDATE grant on the
 * authenticated role entirely. This predicate alone only gates the UI
 * — see /api/account/brand, /api/whatsapp/config, and the owner
 * bumps across the ads/account API routes for the actual boundary.
 */
export function canEditOwnerSettings(role: AccountRole): boolean {
  return role === "owner";
}
