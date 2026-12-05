/**
 * The billing picture of one workspace, as the client screens need it
 * (GET /api/billing/me). Server-only: reads with the service role after
 * requireBillingActor() has identified the caller.
 */

import type { BillingActor } from './actor';
import { paymentsMode, razorpayKeyId, type PaymentsMode } from '@/lib/payments/razorpay';
import type {
  BillingCurrency,
  BillingPeriod,
  BillingPlan,
  Payment,
  PlanStatus,
  WalletTransaction,
} from '@/lib/platform/types';
import { hasMinRole, type AccountRole } from '@/lib/auth/roles';

export interface BillingState {
  /** False before migration 066: screens then behave as before (no paywall). */
  ready: boolean;
  /** The platform admin's own workspace: never billed. */
  exempt: boolean;
  role: AccountRole;
  /** Owners and admins may pay, cancel and change the phone. */
  canManage: boolean;
  accountName: string;
  billingPhone: string | null;
  suspendedForBilling: boolean;
  currency: BillingCurrency;
  walletBalance: number;
  planStatus: PlanStatus;
  plan: BillingPlan | null;
  period: BillingPeriod | null;
  periodStart: string | null;
  periodEnd: string | null;
  graceUntil: string | null;
  cancelAtPeriodEnd: boolean;
  autoRenew: boolean;
  /** Never had a plan: sign-up codes apply. */
  isNew: boolean;
  /** Must pay before using the CRM (no plan yet, or it expired). */
  needsPayment: boolean;
  /** Plans on sale. */
  plans: BillingPlan[];
  payments: Payment[];
  transactions: WalletTransaction[];
  paymentsMode: PaymentsMode;
  razorpayKeyId: string | null;
}

const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

function normalizePlan(p: Record<string, unknown>): BillingPlan {
  const out: Record<string, unknown> = { ...p };
  for (const k of Object.keys(out)) {
    if (k.startsWith('price_') || k.startsWith('msg_')) out[k] = num(out[k]);
  }
  return out as unknown as BillingPlan;
}

export async function loadBillingState(actor: BillingActor): Promise<BillingState> {
  const { db, accountId } = actor;
  const canManage = hasMinRole(actor.role, 'admin');

  const base: BillingState = {
    ready: false,
    exempt: false,
    role: actor.role,
    canManage,
    accountName: actor.accountName,
    billingPhone: actor.billingPhone,
    suspendedForBilling: actor.suspendedForBilling,
    currency: 'INR',
    walletBalance: 0,
    planStatus: 'none',
    plan: null,
    period: null,
    periodStart: null,
    periodEnd: null,
    graceUntil: null,
    cancelAtPeriodEnd: false,
    autoRenew: true,
    isNew: true,
    needsPayment: false,
    plans: [],
    payments: [],
    transactions: [],
    paymentsMode: paymentsMode(),
    razorpayKeyId: razorpayKeyId(),
  };

  const [billingRes, exemptRes, plansRes] = await Promise.all([
    db
      .from('account_billing')
      .select(
        'currency, wallet_balance, plan_id, plan_status, billing_period, current_period_start, current_period_end, grace_until, cancel_at_period_end, auto_renew, first_subscribed_at',
      )
      .eq('account_id', accountId)
      .maybeSingle(),
    db.rpc('billing_is_exempt', { p_account_id: accountId }),
    db.from('billing_plans').select('*').eq('is_active', true).order('created_at', { ascending: true }),
  ]);
  if (billingRes.error || exemptRes.error || plansRes.error) {
    // Most likely migration 066 isn't applied yet: no paywall.
    console.error(
      '[billing state] lookup failed:',
      (billingRes.error ?? exemptRes.error ?? plansRes.error)?.message,
    );
    return base;
  }

  const b = billingRes.data as Record<string, unknown> | null;
  const plans = (plansRes.data ?? []).map((p) => normalizePlan(p as Record<string, unknown>));
  let plan: BillingPlan | null = null;
  if (b?.plan_id) {
    plan = plans.find((p) => p.id === b.plan_id) ?? null;
    if (!plan) {
      // A switched-off plan the account is still on.
      const { data } = await db.from('billing_plans').select('*').eq('id', b.plan_id).maybeSingle();
      plan = data ? normalizePlan(data as Record<string, unknown>) : null;
    }
  }

  const exempt = Boolean(exemptRes.data);
  const planStatus = ((b?.plan_status as PlanStatus) ?? 'none') as PlanStatus;
  const state: BillingState = {
    ...base,
    ready: true,
    exempt,
    currency: (b?.currency as BillingCurrency) ?? 'INR',
    walletBalance: Number(b?.wallet_balance ?? 0),
    planStatus,
    plan,
    period: (b?.billing_period as BillingPeriod) ?? null,
    periodStart: (b?.current_period_start as string) ?? null,
    periodEnd: (b?.current_period_end as string) ?? null,
    graceUntil: (b?.grace_until as string) ?? null,
    cancelAtPeriodEnd: Boolean(b?.cancel_at_period_end),
    autoRenew: b?.auto_renew !== false,
    isNew: !b?.first_subscribed_at,
    needsPayment: !exempt && (planStatus === 'none' || planStatus === 'expired'),
    plans,
  };

  if (canManage) {
    const [payRes, txRes] = await Promise.all([
      db
        .from('payments')
        .select(
          'id, purpose, plan_name, billing_period, currency, price, discount, amount, promo_code, percent_off, provider, status, created_at, paid_at',
        )
        .eq('account_id', accountId)
        .neq('status', 'created')
        .order('created_at', { ascending: false })
        .limit(30),
      db
        .from('wallet_transactions')
        .select('id, created_at, kind, amount, balance_after, currency, description, reference')
        .eq('account_id', accountId)
        .order('created_at', { ascending: false })
        .limit(50),
    ]);
    state.payments = ((payRes.data ?? []) as Payment[]).map((p) => ({
      ...p,
      price: Number(p.price),
      discount: Number(p.discount),
      amount: Number(p.amount),
    }));
    state.transactions = ((txRes.data ?? []) as WalletTransaction[]).map((x) => ({
      ...x,
      amount: Number(x.amount),
      balance_after: Number(x.balance_after),
    }));
  }
  return state;
}
