'use client';

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { format } from 'date-fns';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Checkout } from '@/components/billing/checkout';
import { useBillingState } from '@/hooks/use-billing-state';
import { getDateLocale } from '@/i18n/date-locale';
import {
  GRACE_DAYS,
  RENEW_WINDOW_DAYS,
  periodPrice,
  renewalState,
  walletCoversRenewal,
} from '@/lib/billing/cycle';
import { formatMoney } from '@/lib/billing/money';
import { SettingsPanelHead } from './settings-panel-head';

/**
 * Settings → Billing (migration 066): the plan and its cycle, paying for
 * the next cycle (only in the renewal window, or in grace), cancelling,
 * the WhatsApp number for reminders, the wallet, payment history.
 */
export function BillingSettings() {
  const t = useTranslations('Billing');
  const tp = useTranslations('Billing.period');
  const dateLocale = getDateLocale(useLocale());
  const { state, loading, reload } = useBillingState();
  const [renewOpen, setRenewOpen] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [busy, setBusy] = useState(false);
  const [phone, setPhone] = useState<string | null>(null);

  const fmt = (iso: string | Date | null) => (iso ? format(new Date(iso), 'PP', { locale: dateLocale }) : '—');

  if (loading || !state) {
    return (
      <section>
        <SettingsPanelHead title={t('title')} description={t('description')} />
        {loading ? (
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        ) : (
          <p className="text-sm text-muted-foreground">{t('loadFailed')}</p>
        )}
      </section>
    );
  }

  const cur = state.currency;
  const plan = state.plan;
  const status = state.planStatus;
  const renewal = renewalState(status, state.periodEnd, state.period);
  const price = plan && state.period ? periodPrice(plan, state.period, cur) : null;
  const covered = state.autoRenew && walletCoversRenewal(state.walletBalance, plan, state.period, cur);

  async function setCancel(cancel: boolean) {
    setBusy(true);
    try {
      const res = await fetch('/api/billing/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cancel }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(body.error || t('updateFailed'));
        return;
      }
      toast.success(cancel ? t('cancelled', { date: fmt(state!.periodEnd) }) : t('resumed'));
      setConfirmCancel(false);
      reload();
    } finally {
      setBusy(false);
    }
  }

  async function savePhone() {
    if (phone === null) return;
    setBusy(true);
    try {
      const res = await fetch('/api/billing/phone', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(body.error || t('updateFailed'));
        return;
      }
      toast.success(t('phoneSaved'));
      setPhone(null);
      reload();
    } finally {
      setBusy(false);
    }
  }

  const badge =
    status === 'active' && state.cancelAtPeriodEnd
      ? { label: t('statusCancelling'), variant: 'secondary' as const }
      : status === 'active'
        ? { label: t('statusActive'), variant: 'default' as const }
        : status === 'grace'
          ? { label: t('statusGrace'), variant: 'destructive' as const }
          : { label: t('statusExpired'), variant: 'destructive' as const };

  return (
    <section className="animate-in fade-in-50 duration-200">
      <SettingsPanelHead title={t('title')} description={t('description')} />
      <div className="space-y-6">
        {state.exempt ? (
          <Card>
            <CardContent className="py-6 text-sm text-muted-foreground">{t('exempt')}</CardContent>
          </Card>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>{t('planTitle')}</CardTitle>
                <CardDescription>
                  {!plan
                    ? t('noPlan')
                    : status === 'grace'
                      ? t('graceUntil', { date: fmt(state.graceUntil) })
                      : status === 'expired'
                        ? t('expired', { date: fmt(state.periodEnd) })
                        : state.cancelAtPeriodEnd
                          ? t('ends', { date: fmt(state.periodEnd) })
                          : t('renews', { date: fmt(state.periodEnd) })}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                {plan && (
                  <>
                    <div className="flex items-center gap-2">
                      <p className="text-xl font-semibold text-foreground">{plan.name}</p>
                      <Badge variant={badge.variant}>{badge.label}</Badge>
                    </div>
                    {state.period && price !== null && (
                      <p className="text-sm text-muted-foreground">
                        {t('pricePer', { price: formatMoney(price, cur), period: tp(state.period) })}
                      </p>
                    )}
                  </>
                )}

                {plan && status === 'active' && (
                  <div className="rounded-lg border border-border bg-muted/40 px-3 py-2.5 text-sm">
                    {state.cancelAtPeriodEnd ? (
                      <p className="text-foreground">{t('cancelledNote', { date: fmt(state.periodEnd) })}</p>
                    ) : renewal.canRenew ? (
                      <p className="text-foreground">
                        {covered
                          ? t('renewWalletPays', { price: formatMoney(price ?? 0, cur), date: fmt(state.periodEnd) })
                          : t('renewPayNow', {
                              price: formatMoney(price ?? 0, cur),
                              date: fmt(state.periodEnd),
                              days: state.period ? GRACE_DAYS[state.period] : 0,
                            })}
                      </p>
                    ) : (
                      <p className="text-muted-foreground">
                        {t('renewOpensOn', {
                          date: fmt(renewal.opensAt),
                          days: state.period ? RENEW_WINDOW_DAYS[state.period] : 0,
                        })}
                      </p>
                    )}
                  </div>
                )}
                {status === 'grace' && (
                  <p className="text-sm text-destructive">{t('graceNote', { date: fmt(state.graceUntil) })}</p>
                )}

                {state.canManage && plan && (
                  <div className="flex flex-wrap gap-2">
                    <Button disabled={!renewal.canRenew} onClick={() => setRenewOpen(true)}>
                      {t('payNextCycle')}
                    </Button>
                    {status === 'active' &&
                      (state.cancelAtPeriodEnd ? (
                        <Button variant="outline" disabled={busy} onClick={() => void setCancel(false)}>
                          {t('resume')}
                        </Button>
                      ) : (
                        <Button variant="outline" disabled={busy} onClick={() => setConfirmCancel(true)}>
                          {t('cancel')}
                        </Button>
                      ))}
                  </div>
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
                  {formatMoney(state.walletBalance, cur)}
                </p>
              </CardContent>
            </Card>
          </div>
        )}

        {state.canManage && !state.exempt && (
          <Card>
            <CardHeader>
              <CardTitle>{t('phoneTitle')}</CardTitle>
              <CardDescription>{t('phoneDesc')}</CardDescription>
            </CardHeader>
            <CardContent className="flex max-w-md gap-2">
              <Input
                type="tel"
                placeholder="+91 98765 43210"
                value={phone ?? (state.billingPhone ? `+${state.billingPhone}` : '')}
                onChange={(e) => setPhone(e.target.value)}
              />
              <Button variant="outline" disabled={busy || phone === null} onClick={() => void savePhone()}>
                {t('save')}
              </Button>
            </CardContent>
          </Card>
        )}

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

        {state.canManage && state.payments.length > 0 && (
          <Card>
            <CardHeader>
              <CardTitle>{t('paymentsTitle')}</CardTitle>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t('when')}</TableHead>
                    <TableHead>{t('details')}</TableHead>
                    <TableHead>{t('paymentStatus')}</TableHead>
                    <TableHead className="text-right">{t('amount')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {state.payments.map((p) => (
                    <TableRow key={p.id}>
                      <TableCell className="whitespace-nowrap text-muted-foreground">
                        {format(new Date(p.paid_at ?? p.created_at), 'PP p', { locale: dateLocale })}
                      </TableCell>
                      <TableCell>
                        {p.plan_name} · {tp(p.billing_period)}
                        {p.promo_code && (
                          <span className="ml-1 text-xs text-muted-foreground">
                            ({p.promo_code}, −{p.percent_off}%)
                          </span>
                        )}
                      </TableCell>
                      <TableCell>
                        <Badge variant={p.status === 'paid' ? 'default' : 'secondary'}>
                          {t(`paymentStatuses.${p.status}`)}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{formatMoney(p.amount, p.currency)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        )}

        {state.canManage && (
          <Card>
            <CardHeader>
              <CardTitle>{t('historyTitle')}</CardTitle>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              {state.transactions.length === 0 ? (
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
                    {state.transactions.map((x) => (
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

      <Dialog open={renewOpen} onOpenChange={setRenewOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{t('payNextCycle')}</DialogTitle>
            <DialogDescription>{t('renewDialogDesc')}</DialogDescription>
          </DialogHeader>
          <Checkout
            state={state}
            mode="renew"
            onPaid={() => {
              setRenewOpen(false);
              reload();
            }}
          />
        </DialogContent>
      </Dialog>

      <Dialog open={confirmCancel} onOpenChange={(o) => !busy && setConfirmCancel(o)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('cancelTitle')}</DialogTitle>
            <DialogDescription>{t('cancelBody', { date: fmt(state.periodEnd) })}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={() => setConfirmCancel(false)}>
              {t('keepPlan')}
            </Button>
            <Button variant="destructive" disabled={busy} onClick={() => void setCancel(true)}>
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              {t('confirmCancel')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
