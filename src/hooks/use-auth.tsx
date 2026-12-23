"use client";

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
import { authClient } from "@/lib/auth/auth-client";
import { DEFAULT_CURRENCY } from "@/lib/currency";
import {
  canEditSettings as canEditSettingsFor,
  canManageMembers as canManageMembersFor,
  canSendMessages as canSendMessagesFor,
  isAccountRole,
  type AccountRole,
} from "@/lib/auth/roles";

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  emailVerified?: boolean;
  image?: string | null;
  created_at?: string;
}

interface Profile {
  id: string;
  full_name: string | null;
  email: string;
  avatar_url: string | null;
  role: string | null;
  beta_features: string[];
  account_id: string | null;
  account_role: AccountRole | null;
}

interface AccountSummary {
  id: string;
  name: string;
  default_currency: string;
}

export type AccountStatus = "loading" | "ready" | "unlinked" | "error";

interface AuthContextValue {
  user: AuthUser | null;
  profile: Profile | null;
  loading: boolean;
  profileLoading: boolean;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  account: AccountSummary | null;
  defaultCurrency: string;
  accountStatus: AccountStatus;
  accountStatusDetail: string | null;
  accountId: string | null;
  accountRole: AccountRole | null;
  isOwner: boolean;
  isAdmin: boolean;
  isAgent: boolean;
  isViewer: boolean;
  canManageMembers: boolean;
  canEditSettings: boolean;
  canSendMessages: boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const PROFILE_FETCH_ATTEMPTS = 3;
const PROFILE_FETCH_RETRY_MS = 400;

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const { data: sessionData, isPending } = authClient.useSession();
  const currentUser: AuthUser | null = sessionData?.user
    ? {
        id: sessionData.user.id,
        email: sessionData.user.email,
        name: sessionData.user.name,
        emailVerified: sessionData.user.emailVerified,
        image: sessionData.user.image ?? null,
        created_at:
          sessionData.user.createdAt instanceof Date
            ? sessionData.user.createdAt.toISOString()
            : typeof sessionData.user.createdAt === "string"
              ? sessionData.user.createdAt
              : undefined,
      }
    : null;

  const [profile, setProfile] = useState<Profile | null>(null);
  const [account, setAccount] = useState<AccountSummary | null>(null);
  const [profileLoading, setProfileLoading] = useState(true);
  const [statusDetail, setStatusDetail] = useState<string | null>(null);
  const lastFetchedUserIdRef = useRef<string | null>(null);

  const fetchProfile = useCallback(async (userId: string) => {
    setProfileLoading(true);
    setStatusDetail(null);
    lastFetchedUserIdRef.current = userId;
    try {
      for (let attempt = 1; ; attempt++) {
        const res = await fetch("/api/account/profile", { cache: "no-store" });
        if (res.ok) {
          const payload = (await res.json()) as {
            profile?: {
              id: string;
              full_name: string | null;
              email: string;
              avatar_url: string | null;
              role: string | null;
              beta_features?: string[];
              account_id: string | null;
              account_role: string | null;
            } | null;
            account?: {
              id: string;
              name: string;
              default_currency?: string | null;
            } | null;
          };

          const row = payload.profile;
          if (row) {
            const role = isAccountRole(row.account_role) ? row.account_role : null;
            setProfile({
              id: row.id,
              full_name: row.full_name,
              email: row.email,
              avatar_url: row.avatar_url,
              role: row.role,
              beta_features: Array.isArray(row.beta_features) ? row.beta_features : [],
              account_id: row.account_id,
              account_role: role,
            });
            if (payload.account) {
              setAccount({
                id: payload.account.id,
                name: payload.account.name,
                default_currency: payload.account.default_currency ?? DEFAULT_CURRENCY,
              });
            } else {
              setAccount(null);
            }
          } else {
            setProfile(null);
            setAccount(null);
          }
          return;
        }

        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        const message = body?.error || `HTTP ${res.status}`;
        if (attempt < PROFILE_FETCH_ATTEMPTS && res.status >= 500) {
          await sleep(PROFILE_FETCH_RETRY_MS);
          continue;
        }
        lastFetchedUserIdRef.current = null;
        setStatusDetail(message);
        return;
      }
    } catch (err) {
      lastFetchedUserIdRef.current = null;
      setStatusDetail(err instanceof Error ? err.message : "Failed to load profile");
    } finally {
      setProfileLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isPending) return;
    if (currentUser?.id) {
      if (currentUser.id !== lastFetchedUserIdRef.current) {
        void fetchProfile(currentUser.id);
      }
    } else {
      lastFetchedUserIdRef.current = null;
      setProfile(null);
      setAccount(null);
      setStatusDetail(null);
      setProfileLoading(false);
    }
  }, [isPending, currentUser?.id, fetchProfile]);

  const signOut = useCallback(async () => {
    await authClient.signOut();
    lastFetchedUserIdRef.current = null;
    setProfile(null);
    setAccount(null);
    window.location.href = "/login";
  }, []);

  const refreshProfile = useCallback(async () => {
    if (!currentUser?.id) return;
    await fetchProfile(currentUser.id);
  }, [currentUser?.id, fetchProfile]);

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

  const accountStatus: AccountStatus = !currentUser
    ? "loading"
    : profileLoading
      ? "loading"
      : !profile
        ? "error"
        : derived.accountId && derived.accountRole
          ? "ready"
          : "unlinked";

  return (
    <AuthContext.Provider
      value={{
        user: currentUser,
        profile,
        loading: isPending,
        profileLoading,
        signOut,
        refreshProfile,
        account,
        defaultCurrency: account?.default_currency ?? DEFAULT_CURRENCY,
        accountStatus,
        accountStatusDetail: statusDetail,
        ...derived,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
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
      accountStatus: "loading",
      accountStatusDetail: null,
      accountId: null,
      accountRole: null,
      isOwner: false,
      isAdmin: false,
      isAgent: false,
      isViewer: false,
      canManageMembers: false,
      canEditSettings: false,
      canSendMessages: false,
    };
  }
  return ctx;
}
