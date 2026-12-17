"use client";

import { revokeDevicePush } from "@/lib/push/device";
import {
  createContext,
  useContext,
  useEffect,
  useState,
  useCallback,
  useMemo,
  useRef,
  type ReactNode,
} from "react";
import { createClient } from "@/lib/supabase/client";
import type { User } from "@supabase/supabase-js";
import { NextIntlClientProvider } from "next-intl";
import { DEFAULT_CURRENCY } from "@/lib/currency";
import {
  canEditSettings as canEditSettingsFor,
  canManageMembers as canManageMembersFor,
  canSendMessages as canSendMessagesFor,
  isAccountRole,
  type AccountRole,
} from "@/lib/auth/roles";
import { isWorkspacePermission, type WorkspacePermission } from "@/lib/auth/permissions";
import { DEFAULT_TIME_ZONE, isTimeZone, setTimeZone } from "@/lib/i18n/time-zone";
import { isMode, isThemeId, type Mode, type ThemeId } from "@/lib/themes";
import {
  installAuthTraceHandle,
  recordAuthTrace,
} from "@/lib/diagnostics/auth-trace";

interface Profile {
  id: string;
  full_name: string | null;
  email: string;
  avatar_url: string | null;
  role: string | null;
  /**
   * Opted-in beta feature keys for this account. No current feature
   * reads this — Flows was the last user and went to soft-GA in PR
   * #134 — but the column survives for future beta gates.
   */
  beta_features: string[];
  account_id: string | null;
  account_role: AccountRole | null;
}

interface AccountSummary {
  id: string;
  name: string;
  /** Default deal currency (ISO-4217). NOT NULL DEFAULT 'USD' in the
   *  DB (migration 021); narrowed to DEFAULT_CURRENCY when absent. */
  default_currency: string;
  /** White-label display name (migration 043). Null = use the generic
   *  product name; see src/lib/branding/brand.ts. */
  brand_name: string | null;
  /** Public URL of the uploaded logo (migration 043), or null. */
  logo_url: string | null;
  /** Brand display mode ('logo' | 'text' | 'both') (migration 048). */
  brand_display_mode?: string | null;
  /** Brand logo size ('sm' | 'md' | 'lg') (migration 048). */
  brand_logo_size?: string | null;
  /**
   * Account-wide appearance (migration 051). The owner's choice —
   * every member's `<AccountThemeSync>` applies these to `useTheme()`,
   * so this is the source of truth rather than a per-device pick.
   *
   * `null` means the database predates 051 (the columns are NOT NULL
   * with a default once it is applied, so a real row is never null).
   * Consumers must treat null as "leave the local choice alone" rather
   * than substituting a default — see the mapping in `fetchProfile`.
   */
  theme?: ThemeId | null;
  mode?: Mode | null;
  /** IANA zone of the business (migration 080). */
  timezone?: string;
}

interface AuthContextValue {
  user: User | null;
  profile: Profile | null;
  /**
   * Session-level loading. Flips to false as soon as we know whether
   * a user is signed in, *without* waiting for the profile row. Use
   * this for chrome (sidebar / header) that can render with just the
   * user object.
   */
  loading: boolean;
  /**
   * Profile-row loading. Stays true until `fetchProfile` settles
   * (success, missing row, or error). Code that branches on
   * `profile.beta_features` MUST gate on this — otherwise it sees the
   * `{ loading: false, profile: null }` window during initial load
   * and may take the "not opted in" branch incorrectly.
   */
  profileLoading: boolean;
  signOut: () => Promise<void>;
  /** Re-fetch the current user's profile row — call after a save from
   *  the settings form so header/sidebar reflect the change without a
   *  full page reload. */
  refreshProfile: () => Promise<void>;

  // ----------------------------------------------------------
  // Account-scoped context (added by the account-sharing series)
  //
  // All of these are nullable until `profileLoading` is false.
  // After the profile resolves they're guaranteed to be set,
  // because migration 017 made `account_id` / `account_role`
  // NOT NULL on `profiles`.
  // ----------------------------------------------------------

  /** Account id the current user belongs to. Null while loading. */
  accountId: string | null;
  /** Role within that account. Null while loading. */
  accountRole: AccountRole | null;
  /** Lightweight account meta — id + name + default_currency. Null while loading. */
  account: AccountSummary | null;
  /** Account default deal currency. Falls back to DEFAULT_CURRENCY
   *  while loading or when no account is resolved, so callers can use
   *  it unconditionally. */
  defaultCurrency: string;
  /** True if `accountRole === 'owner'`. */
  isOwner: boolean;
  /** True if `accountRole === 'admin'` (does NOT include owner — use canManageMembers for "admin or above"). */
  isAdmin: boolean;
  /** True if `accountRole === 'agent'`. */
  isAgent: boolean;
  /** True if `accountRole === 'viewer'`. */
  isViewer: boolean;
  /** True if the caller can manage members (admin+). */
  canManageMembers: boolean;
  /** True if the caller can edit account-wide settings (admin+). */
  canEditSettings: boolean;
  /** True if the caller can send messages and edit operational data (agent+). */
  canSendMessages: boolean;
  workspacePermissions: ReadonlySet<WorkspacePermission> | null;
}

const AuthContext = createContext<AuthContextValue | null>(null);

/**
 * How long to wait before asking the server whether a null-session
 * event was real.
 *
 * Long enough for auth-js to finish an in-flight refresh and emit the
 * session it recovers; short enough that a genuine sign-out still feels
 * immediate. The measurement in docs/p0-bug-01-informe.md put the old
 * gap between event and redirect at 3 ms.
 */
const SIGN_OUT_CONFIRM_DELAY_MS = 1_200;

const PERMISSIONS_REFRESH_MS = 60_000;

/** The same one i18n/request.ts uses. */
const LOCALE = process.env.NEXT_PUBLIC_APP_LOCALE || "en";

/**
 * Is this failure "the network let us down" rather than "the server
 * says you are not signed in"?
 *
 * Only the second justifies ending the session. auth-js marks the first
 * kind with `AuthRetryableFetchError`, and its own refresh path makes
 * exactly this distinction — see the comment at GoTrueClient
 * `_recoverAndRefresh`, which refuses to drop a session on a retryable
 * error. Anything without a definite HTTP status is treated as
 * transport, which is the conservative reading.
 */
function isRetryableAuthFailure(error: unknown): boolean {
  if (!error) return false;
  const err = error as { name?: string; status?: number };
  if (err.name === "AuthRetryableFetchError") return true;
  if (typeof err.status !== "number") return true;
  // 5xx is the server failing, not the caller being unauthenticated.
  return err.status >= 500;
}

type AccountRow = Partial<AccountSummary> & { id: string; name: string };

/**
 * The caller's account. Without an id, RLS is what picks the row (a person
 * belongs to one account), so it does not have to wait for the profile.
 *
 * Asking for a column PostgREST does not know about yet (42703) is not a
 * broken account — it is a database running behind the deployed code, either
 * the brief window while the schema cache reloads or a self-host that has not
 * pasted the latest bundle from docs/deploy/ yet.
 *
 * Degrade ONE migration at a time. The previous version fell straight from
 * the full list to the 021 columns, so a database missing only 051 also lost
 * brand_name / logo_url — the sidebar silently dropped the account's logo and
 * name and looked like the branding had been deleted. Stepping down a tier at
 * a time keeps every column the database actually has.
 */
async function readAccount(
  supabase: ReturnType<typeof createClient>,
  accountId?: string,
): Promise<{
  row: AccountRow | null;
  error: { message: string; details?: string | null; hint?: string | null; code?: string } | null;
}> {
  // Newest first; each entry drops exactly one release's columns.
  const COLUMN_TIERS = [
    "id, name, default_currency, brand_name, logo_url, brand_display_mode, brand_logo_size, theme, mode, timezone", // 080
    "id, name, default_currency, brand_name, logo_url, brand_display_mode, brand_logo_size, theme, mode", // 051
    "id, name, default_currency, brand_name, logo_url, brand_display_mode, brand_logo_size", // 048
    "id, name, default_currency, brand_name, logo_url", // 043
    "id, name, default_currency", // 021
  ];
  let error = null;
  for (const columns of COLUMN_TIERS) {
    const table = supabase.from("accounts").select(columns);
    const attempt = accountId
      ? await table.eq("id", accountId).maybeSingle()
      : await table.limit(2);
    if (!attempt.error) {
      const row = Array.isArray(attempt.data)
        ? attempt.data.length === 1 ? attempt.data[0] : null
        : attempt.data;
      return { row: row as AccountRow | null, error: null };
    }
    error = attempt.error;
  }
  return { row: null, error };
}

/** Rejects only when there was no answer, which says nothing about access. */
async function readPermissions(signal?: AbortSignal) {
  const response = await fetch("/api/account/permissions", { cache: "no-store", signal });
  return response.ok ? await response.json() : null;
}

/**
 * AuthProvider — wrap this around the dashboard layout.
 * Makes ONE getSession() call for the whole tree instead of one per
 * component, avoiding internal lock contention in the Supabase client.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [account, setAccount] = useState<AccountSummary | null>(null);
  const [loading, setLoading] = useState(true);
  // Tracked separately from `loading`. The session settles fast (one
  // local cookie read); the profile fetch crosses the network and
  // settles later. Callers that gate on `profile.*` need to know which
  // window they're in — see the type doc above.
  const [profileLoading, setProfileLoading] = useState(true);

  // Tracks the user ID we've successfully initiated/completed fetching
  // a profile for. This prevents redundant re-fetches and toggling
  // profileLoading back to true on window focus events/token refresh.
  const lastFetchedUserIdRef = useRef<string | null>(null);

  // The first permissions request, sent along with the profile instead of
  // after it (PERF-004). The effect below takes it once and checks that it is
  // for the account the profile turned out to have.
  const firstPermissionsRef = useRef<Promise<unknown> | null>(null);

  // Shared across init, auth-state-change listener, and the exposed
  // refreshProfile() callback. Reads the current session's user id and
  // pulls the matching profile row along with its account summary.
  const fetchProfile = useCallback(async (userId: string) => {
    const supabase = createClient();
    setProfileLoading(true);
    lastFetchedUserIdRef.current = userId;
    const accountRead = readAccount(supabase);
    // Awaited further down; until then a failure here is not unhandled.
    accountRead.catch(() => {});
    try {
      const { data, error } = await supabase
        .from("profiles")
        .select(
          "id, full_name, email, avatar_url, role, beta_features, account_id, account_role",
        )
        .eq("user_id", userId)
        .maybeSingle();

      if (error) {
        console.error("[AuthProvider] fetchProfile error:", {
          message: error.message,
          details: error.details,
          hint: error.hint,
          code: error.code,
        });
        lastFetchedUserIdRef.current = null;
        return;
      }

      if (data) {
        // Load the account with a plain lookup by id instead of an
        // embedded FK join. The embed (`account:accounts!inner(...)`)
        // forces PostgREST to resolve the profiles.account_id →
        // accounts.id relationship from its schema cache; a stale cache
        // (common right after a migration adds the FK) makes it fail
        // hard with PGRST200 and blanks the whole profile — the user
        // then loses account context everywhere (issue #294). A point
        // lookup by id needs no relationship inference, so the profile
        // (with account_id / account_role) still resolves even if the
        // account name lookup itself can't.
        let accountRow: AccountSummary | null = null;
        if (data.account_id) {
          // The parallel read normally has it already. Look it up by id only
          // when it does not match the profile.
          let { row: account, error: accountErr } = await accountRead;
          if (!accountErr && account?.id !== data.account_id) {
            ({ row: account, error: accountErr } = await readAccount(supabase, data.account_id));
          }

          if (accountErr) {
            console.error("[AuthProvider] fetchAccount error:", {
              message: accountErr.message,
              details: accountErr.details,
              hint: accountErr.hint,
              code: accountErr.code,
            });
          } else if (account) {
            const row = account;
            accountRow = {
              id: row.id,
              name: row.name,
              default_currency: row.default_currency ?? DEFAULT_CURRENCY,
              brand_name: row.brand_name ?? null,
              logo_url: row.logo_url ?? null,
              // Selected since 048 but never mapped, so `resolveBrand`
              // always fell back to "both" / "sm" and an owner's display
              // -mode and logo-size choices silently did nothing.
              brand_display_mode: row.brand_display_mode ?? null,
              brand_logo_size: row.brand_logo_size ?? null,
              // `null`, NOT the catalog default: on a migrated database
              // these columns are NOT NULL with a default, so null can
              // only mean "this database predates 051". Defaulting here
              // instead made AccountThemeSync force violet/dark on every
              // load, overriding each member's own pick and making the
              // owner's choice look like it never saved.
              theme: isThemeId(row.theme) ? row.theme : null,
              mode: isMode(row.mode) ? row.mode : null,
              timezone: isTimeZone(row.timezone) ? row.timezone : DEFAULT_TIME_ZONE,
            };
          }
        }

        // Narrow the DB enum into our AccountRole union. The DB
        // constraint should make this unconditional, but a future
        // migration that broadens the enum without updating TS would
        // otherwise crash here — fall back to null and let UI gates
        // treat the caller as least-privileged.
        const accountRole = isAccountRole(data.account_role)
          ? data.account_role
          : null;

        setProfile({
          id: data.id,
          full_name: data.full_name,
          email: data.email,
          avatar_url: data.avatar_url,
          role: data.role,
          // `beta_features` is `NOT NULL DEFAULT ARRAY[]` in the DB, but
          // narrow defensively in case the column hasn't been migrated yet
          // (older deployments running 011 lazily) — `null` reads as no
          // opt-ins, which is the safe default for any future beta gate.
          beta_features: data.beta_features ?? [],
          account_id: data.account_id ?? null,
          account_role: accountRole,
        });
        // Before anything that shows or groups dates renders with it.
        setTimeZone(accountRow?.timezone);
        setAccount(accountRow);
      } else {
        lastFetchedUserIdRef.current = null;
      }
    } catch (err) {
      console.error("[AuthProvider] fetchProfile threw:", err);
      lastFetchedUserIdRef.current = null;
    } finally {
      setProfileLoading(false);
    }
  }, []);

  // First load of a user: everything the screens wait for, in one round.
  const loadUser = useCallback((userId: string) => {
    if (userId === lastFetchedUserIdRef.current) return;
    const request = document.visibilityState === "hidden" ? null : readPermissions();
    request?.catch(() => {});
    firstPermissionsRef.current = request;
    void fetchProfile(userId);
  }, [fetchProfile]);

  // Set by `signOut()` so the listener can tell a user-initiated sign
  // out (apply at once) from one the library reported on its own
  // (verify first). Survives across renders because the auth listener
  // reads it long after signOut returns.
  const deliberateSignOutRef = useRef(false);

  useEffect(() => {
    const supabase = createClient();
    let mounted = true;
    let pendingSignOutTimer: ReturnType<typeof setTimeout> | null = null;

    // P0-BUG-01 diagnostics. The visibility listener is registered
    // alongside the auth subscription so the trace interleaves the two
    // in one ordered timeline — the question being answered is which
    // auth event follows a return to the tab, and by how long.
    installAuthTraceHandle();
    const onVisibilityForTrace = () => {
      recordAuthTrace("visibility", document.visibilityState);
    };
    document.addEventListener("visibilitychange", onVisibilityForTrace);

    // ---- Sign-out confirmation (P0-BUG-03, defect B) ----
    //
    // A null-session event is a question, not an answer. These helpers
    // hold the app steady while that question is settled.

    const applySignedOut = () => {
      if (!mounted) return;
      lastFetchedUserIdRef.current = null;
      firstPermissionsRef.current = null;
      setUser(null);
      setProfile(null);
      setAccount(null);
      setProfileLoading(false);
      setLoading(false);
    };

    const cancelPendingSignOut = () => {
      if (pendingSignOutTimer !== null) {
        clearTimeout(pendingSignOutTimer);
        pendingSignOutTimer = null;
      }
    };

    const confirmSignOut = () => {
      // Already checking; a second event during the window changes
      // nothing.
      if (pendingSignOutTimer !== null) return;

      pendingSignOutTimer = setTimeout(async () => {
        pendingSignOutTimer = null;
        if (!mounted) return;

        let confirmed: boolean;
        try {
          const { data, error } = await supabase.auth.getUser();
          if (data?.user) {
            // The session was there all along. Adopt it and carry on —
            // the user never noticed anything.
            recordAuthTrace("auth-event", "signout:refuted", { hasSession: true });
            if (!mounted) return;
            setUser(data.user);
            loadUser(data.user.id);
            setLoading(false);
            return;
          }
          // Only a definitive "no user" counts. A transport failure is
          // not evidence of anything.
          confirmed = !isRetryableAuthFailure(error);
        } catch {
          // Threw rather than returned an error: treat as transport.
          confirmed = false;
        }

        if (!confirmed) {
          // Keep the session as-is. This fails OPEN on purpose, and it
          // is not a security decision: `user` here drives UI only.
          // Authorisation lives in the proxy and in RLS, neither of
          // which will serve data to an invalid token. The cost of a
          // wrong guess in this direction is a stale-looking screen;
          // in the other direction it is the user's work, destroyed.
          recordAuthTrace("auth-event", "signout:unverified", { hasSession: false });
          setLoading(false);
          return;
        }

        recordAuthTrace("auth-event", "signout:confirmed", { hasSession: false });
        applySignedOut();
      }, SIGN_OUT_CONFIRM_DELAY_MS);
    };

    const safetyTimer = setTimeout(() => {
      if (mounted) {
        console.warn("[AuthProvider] getSession() timed out after 3s");
        setLoading(false);
        setProfileLoading(false);
      }
    }, 3000);

    const init = async () => {
      try {
        const {
          data: { session },
          error,
        } = await supabase.auth.getSession();

        if (error) console.error("[AuthProvider] getSession error:", error.message);

        if (!mounted) return;
        const currentUser = session?.user ?? null;
        setUser(currentUser);

        if (currentUser) {
          // Don't block session loading on profile fetch — chrome
          // (header, sidebar) can render from the user object alone,
          // profile enriches async. Callers that need to branch on
          // profile data gate on `profileLoading` instead.
          loadUser(currentUser.id);
        } else {
          // No user → no profile to load. Flip profileLoading off so
          // pages that gate on it don't wait forever on the logged-out
          // path (the route guard or redirect should fire instead).
          setProfileLoading(false);
        }
      } catch (err) {
        console.error("[AuthProvider] init threw:", err);
      } finally {
        if (mounted) setLoading(false);
        clearTimeout(safetyTimer);
      }
    };

    init();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!mounted) return;
      // Diagnostic for P0-BUG-01. No-op unless NEXT_PUBLIC_AUTH_TRACE=1.
      recordAuthTrace("auth-event", _event, { hasSession: session !== null });
      const currentUser = session?.user ?? null;

      if (currentUser) {
        // A session arrived, so any pending confirmation is moot.
        cancelPendingSignOut();
        setUser(currentUser);
        loadUser(currentUser.id);
        setLoading(false);
        return;
      }

      // ---- Null session. Do NOT take it at face value. ----
      //
      // This is the fix for defect B. P0-BUG-01 measured the old
      // behaviour: a SIGNED_OUT arrived and 3 ms later the shell had
      // already redirected. There was no window in which anything could
      // check whether the session was actually gone.
      //
      // A deliberate signOut() is different — the user asked for it, so
      // it applies at once and without a network round trip.
      if (deliberateSignOutRef.current) {
        applySignedOut();
        return;
      }

      confirmSignOut();
    });

    return () => {
      mounted = false;
      clearTimeout(safetyTimer);
      cancelPendingSignOut();
      document.removeEventListener("visibilitychange", onVisibilityForTrace);
      subscription.unsubscribe();
    };
  }, [loadUser]);

  const signOut = useCallback(async () => {
    // Tell the auth listener this one is intentional, so it skips the
    // confirmation round trip and does not leave the UI up for a
    // second after the user clicked "sign out".
    deliberateSignOutRef.current = true;
    const supabase = createClient();
    await revokeDevicePush().catch(() => {});
    await supabase.auth.signOut();
    setUser(null);
    setProfile(null);
    setAccount(null);
    window.location.href = "/login";
  }, []);

  const refreshProfile = useCallback(async () => {
    if (!user?.id) return;
    await fetchProfile(user.id);
  }, [user?.id, fetchProfile]);

  // Derive the role booleans once per profile change rather than on
  // every consumer render. Cheap regardless, but the memo also gives
  // each derived value a stable identity for React.memo / useEffect
  // dependencies downstream.
  const derived = useMemo(() => {
    const role = profile?.account_role ?? null;
    return {
      accountRole: role,
      accountId: profile?.account_id ?? null,
      isOwner: role === "owner",
      isAdmin: role === "admin",
      isAgent: role === "agent",
      isViewer: role === "viewer",
      canManageMembers: role ? canManageMembersFor(role) : false,
      canEditSettings: role ? canEditSettingsFor(role) : false,
      canSendMessages: role ? canSendMessagesFor(role) : false,
    };
  }, [profile?.account_role, profile?.account_id]);

  const permissionIdentity = user?.id && derived.accountId
    ? `${user.id}:${derived.accountId}:${derived.accountRole}`
    : null;
  const [permissionSnapshot, setPermissionSnapshot] = useState<{
    identity: string;
    permissions: ReadonlySet<WorkspacePermission>;
  } | null>(null);

  useEffect(() => {
    if (!permissionIdentity || !derived.accountId) return;
    const controller = new AbortController();
    let requestId = 0;
    const refresh = async () => {
      if (document.visibilityState === "hidden") return;
      const id = ++requestId;
      let permissions: WorkspacePermission[] = [];
      try {
        const first = firstPermissionsRef.current;
        firstPermissionsRef.current = null;
        const payload = (await (first ?? readPermissions(controller.signal))) as {
          accountId?: string;
          permissions?: unknown[];
        } | null;
        if (payload?.accountId === derived.accountId && Array.isArray(payload?.permissions)) {
          permissions = payload.permissions.filter(isWorkspacePermission);
        }
      } catch {
        // The request never got an answer, e.g. a phone waking up without
        // network. That says nothing about access: keep the last answer for
        // this same identity. Every server mutation and data policy rechecks.
        if (id === requestId && !controller.signal.aborted) {
          setPermissionSnapshot((previous) =>
            previous?.identity === permissionIdentity
              ? previous
              : { identity: permissionIdentity, permissions: new Set() },
          );
        }
        return;
      }
      if (id === requestId && !controller.signal.aborted) {
        setPermissionSnapshot({ identity: permissionIdentity, permissions: new Set(permissions) });
      }
    };

    void refresh();
    // The inbox pulse says when they changed (use-total-unread); this is the
    // safety net behind it.
    const timer = window.setInterval(refresh, PERMISSIONS_REFRESH_MS);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("workspace-permissions-updated", refresh);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("workspace-permissions-updated", refresh);
    };
  }, [derived.accountId, permissionIdentity]);

  const workspacePermissions = permissionSnapshot?.identity === permissionIdentity
    ? permissionSnapshot.permissions
    : null;

  return (
    <AuthContext.Provider
      value={{
        user,
        profile,
        loading,
        profileLoading,
        signOut,
        refreshProfile,
        account,
        defaultCurrency: account?.default_currency ?? DEFAULT_CURRENCY,
        ...derived,
        workspacePermissions,
      }}
    >
      {/* Every date below is written on the business's clock. */}
      <NextIntlClientProvider locale={LOCALE} timeZone={account?.timezone ?? DEFAULT_TIME_ZONE}>
        {children}
      </NextIntlClientProvider>
    </AuthContext.Provider>
  );
}

/**
 * useAuth — read the shared auth state from context.
 * Must be used inside an <AuthProvider>.
 */
export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    // Fallback for components rendered outside the provider (shouldn't
    // happen in normal flow, but don't crash the page). Account state
    // collapses to least-privileged null — every `canX` boolean is
    // false so UI gates fail closed.
    return {
      user: null,
      profile: null,
      loading: false,
      profileLoading: false,
      signOut: async () => {
        window.location.href = "/login";
      },
      refreshProfile: async () => {},
      account: null,
      defaultCurrency: DEFAULT_CURRENCY,
      accountId: null,
      accountRole: null,
      isOwner: false,
      isAdmin: false,
      isAgent: false,
      isViewer: false,
      canManageMembers: false,
      canEditSettings: false,
      canSendMessages: false,
      workspacePermissions: null,
    };
  }
  return ctx;
}
