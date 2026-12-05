/** Client-safe types and constants for the platform admin page. */

// ---- Promo codes (migration 065) --------------------------------------

/** Who may use a code: first subscription, renewals, or both. */
export type PromoAppliesTo = 'new' | 'renewal' | 'both';
export const PROMO_APPLIES_TO: readonly PromoAppliesTo[] = ['new', 'renewal', 'both'];

export interface PromoCode {
  id: string;
  code: string;
  description: string | null;
  percent_off: number;
  applies_to: PromoAppliesTo;
  /** Null = every plan. */
  plan_ids: string[] | null;
  max_redemptions: number | null;
  redemption_count: number;
  expires_at: string | null;
  is_active: boolean;
  created_at: string;
}

/** billing_quote() (066): what paying for a plan and period costs now. */
export interface PlanQuote {
  ok: boolean;
  /** On failure: plan_not_found, period_not_offered, renew_not_open or promo_<reason>. */
  reason?: string;
  /** For renew_not_open: when the renewal window opens. */
  opens_at?: string;
  mode?: 'subscribe' | 'renew';
  stage?: 'new' | 'renewal';
  currency?: 'INR' | 'USD';
  plan_name?: string;
  period?: BillingPeriod;
  price?: number;
  discount?: number;
  total?: number;
  promo_code?: string;
  percent_off?: number;
}

/** Failure reasons from billing_quote / billing_assign_plan → Api.billing key. */
export const BILLING_REASON_KEYS: Record<string, string> = {
  promo_not_found: 'promoNotFound',
  promo_expired: 'promoExpired',
  promo_used_up: 'promoUsedUp',
  promo_not_for_plan: 'promoNotForPlan',
  promo_already_used: 'promoAlreadyUsed',
  promo_new_only: 'promoNewOnly',
  promo_renewal_only: 'promoRenewalOnly',
  plan_not_found: 'invalidPlan',
  period_not_offered: 'periodNotOffered',
  renew_not_open: 'renewNotOpen',
  insufficient_balance: 'insufficientBalance',
};

/** One gateway (or free) payment for a plan (066). */
export interface Payment {
  id: string;
  purpose: 'subscribe' | 'renew';
  plan_name: string | null;
  billing_period: BillingPeriod;
  currency: 'INR' | 'USD';
  price: number;
  discount: number;
  amount: number;
  promo_code: string | null;
  percent_off: number | null;
  provider: string;
  status: 'created' | 'paid' | 'failed';
  created_at: string;
  paid_at: string | null;
}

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
export type PlanStatus = 'none' | 'active' | 'grace' | 'expired';
export type BillingPeriod = 'monthly' | 'quarterly' | 'half_yearly' | 'yearly';
export const BILLING_PERIODS: readonly BillingPeriod[] = ['monthly', 'quarterly', 'half_yearly', 'yearly'];

/** The per-period price columns of billing_plans (066); null = not offered. */
export const PLAN_PERIOD_PRICE_FIELDS = [
  'price_1m_inr',
  'price_1m_usd',
  'price_3m_inr',
  'price_3m_usd',
  'price_6m_inr',
  'price_6m_usd',
  'price_12m_inr',
  'price_12m_usd',
] as const;
export type PlanPeriodPriceField = (typeof PLAN_PERIOD_PRICE_FIELDS)[number];

export interface BillingPlan extends Record<PlanPeriodPriceField, number | null> {
  id: string;
  name: string;
  description: string | null;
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
  billing_period: BillingPeriod | null;
  grace_until: string | null;
  cancel_at_period_end: boolean;
  first_subscribed_at: string | null;
  billing_phone: string | null;
  exempt: boolean;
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
    plan_grace: number;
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
  payments: Payment[];
}
