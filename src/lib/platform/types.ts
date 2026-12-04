/** Client-safe types and constants for the platform admin page. */

/** One row of platform_list_accounts(), as the API returns it. */
export interface PlatformAccountRow {
  account_id: string;
  name: string;
  logo_url: string | null;
  created_at: string;
  suspended_at: string | null;
  suspended_reason: string | null;
  owner_user_id: string | null;
  owner_email: string | null;
  owner_name: string | null;
  owner_last_sign_in_at: string | null;
  member_count: number;
  contact_count: number;
  conversation_count: number;
  last_message_at: string | null;
  whatsapp_status: string | null;
  whatsapp_phone_number_id: string | null;
  whatsapp_connection_method: string | null;
  whatsapp_connected_at: string | null;
  plan_name: string | null;
  plan_status: PlanStatus;
  current_period_end: string | null;
  currency: BillingCurrency;
  wallet_balance: number;
}

export interface PlatformAccountsResponse {
  accounts: PlatformAccountRow[];
  total: number;
  page: number;
  pageSize: number;
}

export const PLATFORM_PAGE_SIZE = 25;
export const SUSPEND_REASON_MAX = 500;

// ---- Billing (migration 064) -------------------------------------------

export type BillingCurrency = 'INR' | 'USD';
export const BILLING_CURRENCIES: readonly BillingCurrency[] = ['INR', 'USD'];
export type PlanStatus = 'none' | 'active' | 'expired';
export type BillingPeriod = 'monthly' | 'quarterly' | 'yearly';
export const BILLING_PERIODS: readonly BillingPeriod[] = ['monthly', 'quarterly', 'yearly'];

export interface BillingPlan {
  id: string;
  name: string;
  description: string | null;
  billing_period: BillingPeriod;
  price_inr: number;
  price_usd: number;
  msg_marketing_inr: number;
  msg_marketing_usd: number;
  msg_utility_inr: number;
  msg_utility_usd: number;
  msg_authentication_inr: number;
  msg_authentication_usd: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export type WalletTransactionKind = 'topup' | 'deduction' | 'subscription' | 'message' | 'refund';

export interface WalletTransaction {
  id: string;
  created_at: string;
  kind: WalletTransactionKind;
  amount: number;
  balance_after: number;
  currency: BillingCurrency;
  description: string | null;
  reference: string | null;
}

export interface AccountBillingSummary {
  currency: BillingCurrency;
  wallet_balance: number;
  plan_id: string | null;
  plan_name: string | null;
  plan_status: PlanStatus;
  current_period_start: string | null;
  current_period_end: string | null;
  auto_renew: boolean;
}

// ---- Admin dashboard (migration 064) ------------------------------------

export interface PlatformOverviewDay {
  day: string;
  signups: number;
  incoming: number;
  outgoing: number;
}

export interface PlatformMoney {
  revenue: number;
  topups: number;
  wallets: number;
}

export interface PlatformOverview {
  days: number;
  since: string;
  accounts: {
    total: number;
    new_7d: number;
    new_30d: number;
    new_prev_30d: number;
    suspended: number;
    whatsapp_connected: number;
    plan_active: number;
    plan_expired: number;
    renewing_7d: number;
  };
  messages: { incoming: number; outgoing: number };
  money: Record<BillingCurrency, PlatformMoney>;
  series: PlatformOverviewDay[];
}

export const OVERVIEW_RANGES = [7, 30, 90] as const;

export interface PlatformAccountDetail {
  account: {
    id: string;
    name: string;
    logo_url: string | null;
    created_at: string;
    suspended_at: string | null;
    suspended_reason: string | null;
    suspended_for_billing: boolean;
  };
  owner: { user_id: string; email: string | null; name: string | null; last_sign_in_at: string | null } | null;
  members: {
    user_id: string;
    name: string | null;
    email: string | null;
    role: string;
    joined_at: string | null;
    last_sign_in_at: string | null;
  }[];
  whatsapp: {
    status: string;
    phone_number_id: string;
    waba_id: string | null;
    connection_method: string | null;
    connected_at: string | null;
    token_expires_at: string | null;
  } | null;
  counts: {
    contacts: number;
    conversations: number;
    broadcasts: number;
    automations: number;
    templates: number;
    messages_in_30d: number;
    messages_out_30d: number;
    last_message_at: string | null;
  };
  billing: AccountBillingSummary;
  transactions: WalletTransaction[];
}
