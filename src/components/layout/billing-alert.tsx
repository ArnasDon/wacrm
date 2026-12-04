'use client';

import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { differenceInCalendarDays, format } from 'date-fns';
import { Wallet } from 'lucide-react';

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { cheapestMessagePrice, planPrice, useAccountBilling } from '@/hooks/use-account-billing';
import { getDateLocale } from '@/i18n/date-locale';
import { formatMoney } from '@/lib/billing/money';

/** Days before renewal from which a short wallet is flagged. */
const RENEWAL_WARNING_DAYS = 7;

/**
 * Above every CRM page: warns when the plan renews soon and the wallet
 * can't cover it (the account would be suspended), or when the wallet
 * can no longer pay for a template message. Renders nothing otherwise,
 * and nothing for accounts without a plan.
 */
export function BillingAlert() {
  const t = useTranslations('Billing.alert');
  const dateLocale = getDateLocale(useLocale());
  const { billing } = useAccountBilling();

  if (!billing || billing.plan_status !== 'active' || !billing.plan) return null;

  const cur = billing.currency;
  const balance = billing.wallet_balance;
  const price = planPrice(billing);
  const end = billing.current_period_end ? new Date(billing.current_period_end) : null;
  const daysLeft = end ? differenceInCalendarDays(end, new Date()) : null;

  let title: string | null = null;
  let body: string | null = null;

  if (end && daysLeft !== null && daysLeft <= RENEWAL_WARNING_DAYS && (!billing.auto_renew || balance < price)) {
    title = t('renewalTitle', { date: format(end, 'PP', { locale: dateLocale }) });
    body = billing.auto_renew
      ? t('renewalShort', { price: formatMoney(price, cur), balance: formatMoney(balance, cur) })
      : t('renewalOff');
  } else {
    const cheapest = cheapestMessagePrice(billing);
    if (cheapest > 0 && balance < cheapest) {
      title = t('emptyTitle');
      body = t('emptyBody', { balance: formatMoney(balance, cur) });
    }
  }
  if (!title) return null;

  return (
    <Alert className="mb-4 border-status-warning/40">
      <Wallet className="text-status-warning" />
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>
        {body}{' '}
        <Link href="/settings?tab=billing" className="font-medium text-primary hover:underline">
          {t('viewBilling')}
        </Link>
      </AlertDescription>
    </Alert>
  );
}
