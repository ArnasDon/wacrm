'use client';

import { useLocale, useTranslations } from 'next-intl';
import { format } from 'date-fns';
import { Loader2 } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useAuth } from '@/hooks/use-auth';
import { planPrice, useAccountBilling } from '@/hooks/use-account-billing';
import { getDateLocale } from '@/i18n/date-locale';
import { formatMoney } from '@/lib/billing/money';
import { SettingsPanelHead } from './settings-panel-head';

/**
 * Settings → Billing: the client's plan, wallet balance, message prices
 * and (owners/admins) wallet history. Read-only: plans and top-ups are
 * handled by the service provider in the admin console.
 */
export function BillingSettings() {
  const t = useTranslations('Billing');
  const dateLocale = getDateLocale(useLocale());
  const { canManageMembers } = useAuth();
  const { billing, transactions, loading } = useAccountBilling({ withTransactions: true });

  const fmtDate = (iso: string | null) => (iso ? format(new Date(iso), 'PP', { locale: dateLocale }) : '—');

  if (loading && !billing) {
    return (
      <section>
        <SettingsPanelHead title={t('title')} description={t('description')} />
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
      </section>
    );
  }

  const cur = billing?.currency ?? 'INR';
  const plan = billing?.plan ?? null;
  const status = billing?.plan_status ?? 'none';

  return (
    <section className="animate-in fade-in-50 duration-200">
      <SettingsPanelHead title={t('title')} description={t('description')} />
      <div className="space-y-6">
        <div className="grid gap-4 md:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>{t('planTitle')}</CardTitle>
              <CardDescription>
                {status === 'none'
                  ? t('noPlan')
                  : status === 'expired'
                    ? t('expired', { date: fmtDate(billing?.current_period_end ?? null) })
                    : billing?.auto_renew
                      ? t('renews', { date: fmtDate(billing?.current_period_end ?? null) })
                      : t('ends', { date: fmtDate(billing?.current_period_end ?? null) })}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-1">
              {plan ? (
                <>
                  <div className="flex items-center gap-2">
                    <p className="text-xl font-semibold text-foreground">{plan.name}</p>
                    <Badge variant={status === 'active' ? 'default' : 'destructive'}>
                      {status === 'active' ? t('statusActive') : t('statusExpired')}
                    </Badge>
                  </div>
                  <p className="text-sm text-muted-foreground">
                    {t('pricePer', {
                      price: formatMoney(planPrice(billing!), cur),
                      period: t(`period.${plan.billing_period}`),
                    })}
                  </p>
                  {plan.description && <p className="pt-2 text-sm text-muted-foreground">{plan.description}</p>}
                </>
              ) : (
                <p className="text-sm text-muted-foreground">{t('noPlanBody')}</p>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{t('walletTitle')}</CardTitle>
              <CardDescription>{t('walletDesc')}</CardDescription>
            </CardHeader>
            <CardContent>
              <p className="text-3xl font-semibold tabular-nums text-foreground">
                {formatMoney(billing?.wallet_balance ?? 0, cur)}
              </p>
            </CardContent>
          </Card>
        </div>

        {plan && (
          <Card>
            <CardHeader>
              <CardTitle>{t('messagePrices')}</CardTitle>
              <CardDescription>{t('messagePricesDesc')}</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid gap-3 sm:grid-cols-3">
                {(['marketing', 'utility', 'authentication'] as const).map((c) => (
                  <div key={c} className="rounded-lg border border-border px-3 py-2">
                    <p className="text-xs text-muted-foreground">{t(`category.${c}`)}</p>
                    <p className="text-lg font-semibold tabular-nums text-foreground">
                      {formatMoney(cur === 'USD' ? plan[`msg_${c}_usd`] : plan[`msg_${c}_inr`], cur, 4)}
                    </p>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        )}

        {canManageMembers && (
          <Card>
            <CardHeader>
              <CardTitle>{t('historyTitle')}</CardTitle>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              {transactions.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t('noHistory')}</p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t('when')}</TableHead>
                      <TableHead>{t('details')}</TableHead>
                      <TableHead className="text-right">{t('amount')}</TableHead>
                      <TableHead className="text-right">{t('balanceAfter')}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {transactions.map((x) => (
                      <TableRow key={x.id}>
                        <TableCell className="whitespace-nowrap text-muted-foreground">
                          {format(new Date(x.created_at), 'PP p', { locale: dateLocale })}
                        </TableCell>
                        <TableCell>{x.description || t(`kind.${x.kind}`)}</TableCell>
                        <TableCell className="text-right tabular-nums">
                          {x.amount > 0 ? '+' : ''}
                          {formatMoney(x.amount, x.currency, 4)}
                        </TableCell>
                        <TableCell className="text-right tabular-nums text-muted-foreground">
                          {formatMoney(x.balance_after, x.currency, 4)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        )}
      </div>
    </section>
  );
}
