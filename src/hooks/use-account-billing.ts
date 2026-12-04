'use client';

import { useCallback, useEffect, useState } from 'react';

import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/use-auth';
import type { BillingCurrency, BillingPlan, PlanStatus, WalletTransaction } from '@/lib/platform/types';

export interface AccountBilling {
  currency: BillingCurrency;
  wallet_balance: number;
  plan_status: PlanStatus;
  current_period_start: string | null;
  current_period_end: string | null;
  auto_renew: boolean;
  plan: BillingPlan | null;
}

/**
 * The signed-in account's plan and wallet (migration 064), read through
 * row-level security. `billing` is null when the account has never been
 * billed, or when the billing tables don't exist yet: callers treat that
 * as "no plan", which is also how billing itself treats it.
 */
export function useAccountBilling({ withTransactions = false } = {}) {
  const { accountId, accountRole } = useAuth();
  const [state, setState] = useState<{
    billing: AccountBilling | null;
    transactions: WalletTransaction[];
    loading: boolean;
  }>({ billing: null, transactions: [], loading: true });
  const [version, setVersion] = useState(0);
  const reload = useCallback(() => setVersion((v) => v + 1), []);
  const canReadLedger = withTransactions && (accountRole === 'owner' || accountRole === 'admin');

  useEffect(() => {
    if (!accountId) return;
    let cancelled = false;
    fetchBilling(accountId, canReadLedger).then((next) => {
      if (!cancelled) setState({ ...next, loading: false });
    });
    return () => {
      cancelled = true;
    };
  }, [accountId, canReadLedger, version]);

  return { ...state, reload };
}

async function fetchBilling(
  accountId: string,
  withLedger: boolean,
): Promise<{ billing: AccountBilling | null; transactions: WalletTransaction[] }> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from('account_billing')
    .select(
      'currency, wallet_balance, plan_status, current_period_start, current_period_end, auto_renew, plan:billing_plans(*)',
    )
    .eq('account_id', accountId)
    .maybeSingle();

  let billing: AccountBilling | null = null;
  if (!error && data) {
    const row = data as unknown as AccountBilling & { plan: BillingPlan | BillingPlan[] | null };
    billing = {
      ...row,
      wallet_balance: Number(row.wallet_balance) || 0,
      plan: Array.isArray(row.plan) ? (row.plan[0] ?? null) : row.plan,
    };
  }

  let transactions: WalletTransaction[] = [];
  // The ledger is readable by owners and admins only (RLS).
  if (withLedger) {
    const { data: txns } = await supabase
      .from('wallet_transactions')
      .select('id, created_at, kind, amount, balance_after, currency, description, reference')
      .eq('account_id', accountId)
      .order('created_at', { ascending: false })
      .limit(50);
    transactions = ((txns ?? []) as WalletTransaction[]).map((x) => ({
      ...x,
      amount: Number(x.amount),
      balance_after: Number(x.balance_after),
    }));
  }
  return { billing, transactions };
}

/** The plan's subscription price in the wallet's currency. */
export function planPrice(b: AccountBilling): number {
  if (!b.plan) return 0;
  return Number(b.currency === 'USD' ? b.plan.price_usd : b.plan.price_inr) || 0;
}

/** The cheapest non-zero template price, to tell when the wallet is effectively empty. */
export function cheapestMessagePrice(b: AccountBilling): number {
  if (!b.plan) return 0;
  const p = b.plan;
  const prices =
    b.currency === 'USD'
      ? [p.msg_marketing_usd, p.msg_utility_usd, p.msg_authentication_usd]
      : [p.msg_marketing_inr, p.msg_utility_inr, p.msg_authentication_inr];
  const positive = prices.map(Number).filter((v) => v > 0);
  return positive.length ? Math.min(...positive) : 0;
}
