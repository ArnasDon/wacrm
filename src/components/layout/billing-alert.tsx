'use client';

import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { format } from 'date-fns';
import { AlertTriangle, CalendarClock, Wallet } from 'lucide-react';

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { useBillingState } from '@/hooks/use-billing-state';
import { getDateLocale } from '@/i18n/date-locale';
import { periodPrice, renewalState, walletCoversRenewal } from '@/lib/billing/cycle';
import { formatMoney } from '@/lib/billing/money';

/**
 * Above every CRM page (migration 066):
 *   - in the renewal window: the renewal date, whether the wallet will
 *     pay it, and the choice to pay now or cancel;
 *   - in grace: the date the workspace will be suspended;
 *   - otherwise, when the wallet can't pay for a template message.
 * Renders nothing for workspaces without a plan or exempt from billing.
 */
export function BillingAlert() {
  const t = useTranslations('Billing.alert');
  const dateLocale = getDateLocale(useLocale());
  const { state } = useBillingState();
  if (!state?.ready || state.exempt || !state.plan) return null;

  const cur = state.currency;
  const fmt = (iso: string | null) => (iso ? format(new Date(iso), 'PP', { locale: dateLocale }) : '');
  const link = (
    <Link href="/settings?tab=billing" className="font-medium text-primary hover:underline">
      {t('viewBilling')}
    </Link>
  );

  if (state.planStatus === 'grace') {
    return (
      <Alert variant="destructive" className="mb-4">
        <AlertTriangle />
        <AlertTitle>{t('graceTitle', { date: fmt(state.periodEnd) })}</AlertTitle>
        <AlertDescription>
          {t('graceBody', { date: fmt(state.graceUntil) })} {link}
        </AlertDescription>
      </Alert>
    );
  }
  if (state.planStatus !== 'active') return null;

  const renewal = renewalState(state.planStatus, state.periodEnd, state.period);
  if (renewal.inWindow) {
    const price = state.period ? periodPrice(state.plan, state.period, cur) : null;
    const covered = state.autoRenew && walletCoversRenewal(state.walletBalance, state.plan, state.period, cur);
    return (
      <Alert className="mb-4 border-status-warning/40">
        <CalendarClock className="text-status-warning" />
        <AlertTitle>
          {state.cancelAtPeriodEnd
            ? t('endsTitle', { date: fmt(state.periodEnd) })
            : t('renewsTitle', { date: fmt(state.periodEnd) })}
        </AlertTitle>
        <AlertDescription>
          {state.cancelAtPeriodEnd
            ? t('cancelledBody')
            : covered
              ? t('walletWillPay', { price: formatMoney(price ?? 0, cur) })
              : t('walletShort', {
                  price: formatMoney(price ?? 0, cur),
                  balance: formatMoney(state.walletBalance, cur),
                })}{' '}
          {link}
        </AlertDescription>
      </Alert>
    );
  }

  const p = state.plan;
  const msgPrices =
    cur === 'USD'
      ? [p.msg_marketing_usd, p.msg_utility_usd, p.msg_authentication_usd]
      : [p.msg_marketing_inr, p.msg_utility_inr, p.msg_authentication_inr];
  const positive = msgPrices.map(Number).filter((v) => v > 0);
  const cheapest = positive.length ? Math.min(...positive) : 0;
  if (cheapest > 0 && state.walletBalance < cheapest) {
    return (
      <Alert className="mb-4 border-status-warning/40">
        <Wallet className="text-status-warning" />
        <AlertTitle>{t('emptyTitle')}</AlertTitle>
        <AlertDescription>
          {t('emptyBody', { balance: formatMoney(state.walletBalance, cur) })} {link}
        </AlertDescription>
      </Alert>
    );
  }
  return null;
}
