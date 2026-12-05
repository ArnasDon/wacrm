'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { format, formatDistanceToNow } from 'date-fns';
import { toast } from 'sonner';
import { ArrowLeft, Building2, Loader2 } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useAuth } from '@/hooks/use-auth';
import { getDateLocale } from '@/i18n/date-locale';
import { formatMoney } from '@/lib/billing/money';
import { offeredPeriods, periodPrice } from '@/lib/billing/cycle';
import {
  BILLING_CURRENCIES,
  SUSPEND_REASON_MAX,
  type BillingCurrency,
  type BillingPeriod,
  type BillingPlan,
  type PlatformAccountDetail,
} from '@/lib/platform/types';

async function send(url: string, method: string, body: unknown) {
  const res = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, data };
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 py-1.5 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right text-foreground">{children}</span>
    </div>
  );
}

/** /admin/clients/[id] — one client: team, WhatsApp, usage and billing. */
export function ClientDetail({ accountId }: { accountId: string }) {
  const t = useTranslations('Platform');
  const tb = useTranslations('Platform.billing');
  const tp = useTranslations('Billing.period');
  const fmt = useFormatter();
  const dateLocale = getDateLocale(useLocale());
  const { accountId: ownAccountId } = useAuth();

  const [detail, setDetail] = useState<PlatformAccountDetail | null>(null);
  const [plans, setPlans] = useState<BillingPlan[]>([]);
  const [notFound, setNotFound] = useState(false);
  const [busy, setBusy] = useState(false);

  // Dialog state
  const [suspendOpen, setSuspendOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [walletKind, setWalletKind] = useState<'topup' | 'deduction' | null>(null);
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [planChoice, setPlanChoice] = useState<string>('');
  const [chargePlan, setChargePlan] = useState(true);
  const [planCode, setPlanCode] = useState('');
  const [periodChoice, setPeriodChoice] = useState<BillingPeriod | ''>('');

  const load = useCallback(async () => {
    const [d, p] = await Promise.all([
      fetch(`/api/platform/accounts/${accountId}`),
      fetch('/api/platform/plans'),
    ]);
    if (d.status === 404) {
      setNotFound(true);
      return;
    }
    const dBody = await d.json().catch(() => ({}));
    const pBody = await p.json().catch(() => ({}));
    if (!d.ok) {
      toast.error(dBody.error || t('loadFailed'));
      return;
    }
    setDetail(dBody.detail as PlatformAccountDetail);
    if (p.ok) setPlans((pBody.plans ?? []) as BillingPlan[]);
  }, [accountId, t]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    setPlanChoice(detail?.billing.plan_id ?? '');
  }, [detail?.billing.plan_id]);

  async function run(url: string, method: string, body: unknown, success: string): Promise<boolean> {
    setBusy(true);
    try {
      const { ok, data } = await send(url, method, body);
      if (!ok) {
        toast.error(data.error || t('updateFailed'));
        return false;
      }
      toast.success(success);
      await load();
      return true;
    } catch {
      toast.error(t('updateFailed'));
      return false;
    } finally {
      setBusy(false);
    }
  }

  if (notFound) {
    return (
      <div className="space-y-4">
        <BackLink label={t('backToClients')} />
        <p className="text-sm text-muted-foreground">{t('clientNotFound')}</p>
      </div>
    );
  }
  if (!detail) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  const { account, owner, members, whatsapp, counts, billing, transactions } = detail;
  const payments = detail.payments ?? [];
  const cur = billing.currency;
  const isOwn = account.id === ownAccountId;
  const fmtDate = (iso: string | null) => (iso ? format(new Date(iso), 'PP', { locale: dateLocale }) : '—');
  const fmtDateTime = (iso: string | null) =>
    iso ? format(new Date(iso), 'PP p', { locale: dateLocale }) : '—';
  const fmtAgo = (iso: string | null) =>
    iso ? formatDistanceToNow(new Date(iso), { addSuffix: true, locale: dateLocale }) : t('never');
  const n = (v: number) => fmt.number(Number(v) || 0);
  const activePlans = plans.filter((p) => p.is_active || p.id === billing.plan_id);
  const chosenPlan = plans.find((p) => p.id === planChoice) ?? null;
  const chosenPeriods = chosenPlan ? offeredPeriods(chosenPlan, cur) : [];
  const chosenPeriod: BillingPeriod | null =
    periodChoice && chosenPeriods.includes(periodChoice)
      ? periodChoice
      : billing.billing_period && chosenPeriods.includes(billing.billing_period)
        ? billing.billing_period
        : (chosenPeriods[0] ?? null);
  const chosenPrice = chosenPlan && chosenPeriod ? (periodPrice(chosenPlan, chosenPeriod, cur) ?? 0) : 0;

  return (
    <div className="space-y-6">
      <BackLink label={t('backToClients')} />

      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          {account.logo_url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={account.logo_url}
              alt=""
              className="h-12 w-12 rounded-lg border border-border bg-background object-contain"
            />
          ) : (
            <div className="flex h-12 w-12 items-center justify-center rounded-lg bg-muted">
              <Building2 className="h-6 w-6 text-muted-foreground" />
            </div>
          )}
          <div>
            <h1 className="text-2xl font-bold text-foreground">{account.name}</h1>
            <p className="text-sm text-muted-foreground">
              {t('signedUpOn', { date: fmtDate(account.created_at) })}
              {isOwn && ` · ${t('yourAccount')}`}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {account.suspended_at ? (
            <>
              <Badge variant="destructive">{t('statusSuspended')}</Badge>
              <Button
                variant="outline"
                disabled={busy}
                onClick={() =>
                  void run(
                    `/api/platform/accounts/${account.id}`,
                    'PATCH',
                    { suspended: false },
                    t('reinstatedToast', { name: account.name }),
                  )
                }
              >
                {t('reinstate')}
              </Button>
            </>
          ) : (
            <>
              <Badge variant="outline">{t('statusActive')}</Badge>
              <Button
                variant="outline"
                disabled={busy || isOwn}
                title={isOwn ? t('cannotSuspendOwn') : undefined}
                className="text-destructive hover:text-destructive"
                onClick={() => {
                  setReason('');
                  setSuspendOpen(true);
                }}
              >
                {t('suspend')}
              </Button>
            </>
          )}
        </div>
      </div>

      {account.suspended_at && (
        <div className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-foreground">
          {account.suspended_for_billing ? tb('suspendedForBilling') : t('suspendedManually')}{' '}
          {account.suspended_reason && (
            <span className="text-muted-foreground">
              {t('reasonShown', { reason: account.suspended_reason })}
            </span>
          )}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        {/* Owner & WhatsApp */}
        <Card>
          <CardHeader>
            <CardTitle>{t('ownerTitle')}</CardTitle>
          </CardHeader>
          <CardContent className="divide-y divide-border">
            <Row label={t('ownerName')}>{owner?.name || '—'}</Row>
            <Row label={t('ownerEmail')}>{owner?.email || '—'}</Row>
            <Row label={t('lastSignIn')}>{fmtAgo(owner?.last_sign_in_at ?? null)}</Row>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{t('colWhatsApp')}</CardTitle>
          </CardHeader>
          <CardContent className="divide-y divide-border">
            {whatsapp ? (
              <>
                <Row label={t('colStatus')}>
                  <Badge variant={whatsapp.status === 'connected' ? 'default' : 'secondary'}>
                    {whatsapp.status === 'connected' ? t('waConnected') : t('waNotConnected')}
                  </Badge>
                </Row>
                <Row label={t('waMethod')}>
                  {whatsapp.connection_method === 'embedded' ? t('waEmbedded') : t('waManual')}
                </Row>
                <Row label={t('waPhoneId')}>
                  <span className="font-mono text-xs">{whatsapp.phone_number_id}</span>
                </Row>
                <Row label={t('waConnectedAt')}>{fmtDate(whatsapp.connected_at)}</Row>
              </>
            ) : (
              <p className="text-sm text-muted-foreground">{t('waNone')}</p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{t('usageTitle')}</CardTitle>
          </CardHeader>
          <CardContent className="divide-y divide-border">
            <Row label={t('colContacts')}>{n(counts.contacts)}</Row>
            <Row label={t('conversations')}>{n(counts.conversations)}</Row>
            <Row label={t('messages30')}>
              {t('inOut', { incoming: n(counts.messages_in_30d), outgoing: n(counts.messages_out_30d) })}
            </Row>
            <Row label={t('broadcasts')}>{n(counts.broadcasts)}</Row>
            <Row label={t('automations')}>{n(counts.automations)}</Row>
            <Row label={t('colLastActivity')}>{fmtAgo(counts.last_message_at)}</Row>
          </CardContent>
        </Card>
      </div>

      {/* Billing */}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>{tb('walletTitle')}</CardTitle>
            <CardDescription>{tb('walletDesc')}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-3xl font-semibold tabular-nums text-foreground">
              {formatMoney(billing.wallet_balance, cur)}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                disabled={busy}
                onClick={() => {
                  setAmount('');
                  setNote('');
                  setWalletKind('topup');
                }}
              >
                {tb('topUp')}
              </Button>
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => {
                  setAmount('');
                  setNote('');
                  setWalletKind('deduction');
                }}
              >
                {tb('deduct')}
              </Button>
            </div>
            <div className="flex flex-wrap items-center gap-3 border-t border-border pt-4">
              <Label className="text-muted-foreground">{tb('currency')}</Label>
              <Select
                value={cur}
                onValueChange={(v) =>
                  v !== cur &&
                  void run(
                    `/api/platform/accounts/${account.id}/billing`,
                    'PATCH',
                    { currency: v as BillingCurrency },
                    tb('settingsSaved'),
                  )
                }
              >
                <SelectTrigger size="sm" className="w-28" disabled={busy || billing.wallet_balance !== 0}>
                  <SelectValue>{cur}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {BILLING_CURRENCIES.map((c) => (
                    <SelectItem key={c} value={c}>
                      {c}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {billing.wallet_balance !== 0 && (
                <span className="text-xs text-muted-foreground">{tb('currencyLockedHint')}</span>
              )}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{tb('planTitle')}</CardTitle>
            <CardDescription>
              {billing.plan_status === 'none'
                ? tb('noPlanDesc')
                : billing.plan_status === 'expired'
                  ? tb('expiredDesc', { plan: billing.plan_name ?? '—', date: fmtDate(billing.current_period_end) })
                  : billing.plan_status === 'grace'
                    ? tb('graceDesc', { plan: billing.plan_name ?? '—', date: fmtDate(billing.grace_until) })
                    : billing.cancel_at_period_end
                      ? tb('cancellingDesc', { plan: billing.plan_name ?? '—', date: fmtDate(billing.current_period_end) })
                  : tb('activeDesc', {
                      plan: billing.plan_name ?? '—',
                      date: fmtDate(billing.current_period_end),
                    })}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {(billing.billing_phone || billing.exempt) && (
              <p className="text-sm text-muted-foreground">
                {billing.exempt
                  ? tb('exempt')
                  : tb('billingPhone', { phone: `+${billing.billing_phone}` })}
              </p>
            )}
            <div className="flex flex-wrap items-end gap-3">
              <div className="space-y-1.5">
                <Label className="text-muted-foreground">{tb('choosePlan')}</Label>
                <Select value={planChoice} onValueChange={(v) => setPlanChoice(String(v ?? ''))}>
                  <SelectTrigger className="w-60">
                    <SelectValue>
                      {chosenPlan ? chosenPlan.name : tb('selectPlan')}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {activePlans.map((p) => (
                      <SelectItem key={p.id} value={p.id}>
                        {p.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {chosenPlan && (
                <div className="space-y-1.5">
                  <Label className="text-muted-foreground">{tb('choosePeriod')}</Label>
                  <Select
                    value={chosenPeriod ?? ''}
                    onValueChange={(v) => setPeriodChoice(String(v ?? '') as BillingPeriod)}
                  >
                    <SelectTrigger className="w-56">
                      <SelectValue>
                        {chosenPeriod
                          ? `${tp(chosenPeriod)} · ${formatMoney(chosenPrice, cur)}`
                          : tb('noPeriods')}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {chosenPeriods.map((per) => (
                        <SelectItem key={per} value={per}>
                          {tp(per)} · {formatMoney(periodPrice(chosenPlan, per, cur) ?? 0, cur)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
              <div className="space-y-1.5">
                <Label htmlFor="admin-plan-code" className="text-muted-foreground">
                  {tb('promoCode')}
                </Label>
                <Input
                  id="admin-plan-code"
                  value={planCode}
                  maxLength={32}
                  className="w-40 font-mono uppercase"
                  placeholder={tb('promoOptional')}
                  onChange={(e) => setPlanCode(e.target.value.toUpperCase().replace(/\s/g, ''))}
                />
              </div>
              <Button
                disabled={busy || !planChoice || !chosenPeriod}
                onClick={() =>
                  void run(
                    `/api/platform/accounts/${account.id}/plan`,
                    'PUT',
                    { plan_id: planChoice, period: chosenPeriod, charge: chargePlan, code: planCode || undefined },
                    tb('planSaved'),
                  ).then((ok) => ok && setPlanCode(''))
                }
              >
                {billing.plan_id === planChoice && billing.plan_status === 'active'
                  ? tb('restartPlan')
                  : tb('assignPlan')}
              </Button>
            </div>
            {plans.length === 0 && (
              <p className="text-sm text-muted-foreground">
                {tb('noPlansYet')}{' '}
                <Link href="/admin/plans" className="text-primary hover:underline">
                  {tb('createPlanLink')}
                </Link>
              </p>
            )}
            <label className="flex items-center gap-2 text-sm text-foreground">
              <Switch checked={chargePlan} onCheckedChange={setChargePlan} />
              {chosenPlan
                ? tb('chargeNow', { price: formatMoney(chosenPrice, cur) })
                : tb('chargeNowGeneric')}
            </label>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
              <label className="flex items-center gap-2 text-sm text-foreground">
                <Switch
                  checked={billing.auto_renew}
                  disabled={busy}
                  onCheckedChange={(v) =>
                    void run(
                      `/api/platform/accounts/${account.id}/billing`,
                      'PATCH',
                      { auto_renew: v },
                      tb('settingsSaved'),
                    )
                  }
                />
                {tb('autoRenew')}
              </label>
              {billing.plan_status !== 'none' && (
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  className="text-muted-foreground"
                  onClick={() =>
                    void run(
                      `/api/platform/accounts/${account.id}/plan`,
                      'PUT',
                      { plan_id: null },
                      tb('planRemoved'),
                    )
                  }
                >
                  {tb('removePlan')}
                </Button>
              )}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Team */}
      <Card>
        <CardHeader>
          <CardTitle>{t('teamTitle', { count: members.length })}</CardTitle>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('ownerName')}</TableHead>
                <TableHead>{t('ownerEmail')}</TableHead>
                <TableHead>{t('role')}</TableHead>
                <TableHead>{t('joined')}</TableHead>
                <TableHead>{t('lastSignIn')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {members.map((m) => (
                <TableRow key={m.user_id}>
                  <TableCell className="text-foreground">{m.name || '—'}</TableCell>
                  <TableCell className="text-muted-foreground">{m.email || '—'}</TableCell>
                  <TableCell className="capitalize">{m.role}</TableCell>
                  <TableCell>{fmtDate(m.joined_at)}</TableCell>
                  <TableCell>{fmtAgo(m.last_sign_in_at)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* Gateway payments (066) */}
      {payments.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>{tb('paymentsTitle')}</CardTitle>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{tb('when')}</TableHead>
                  <TableHead>{tb('details')}</TableHead>
                  <TableHead>{tb('paymentStatus')}</TableHead>
                  <TableHead className="text-right">{tb('amount')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {payments.map((p) => (
                  <TableRow key={p.id}>
                    <TableCell className="whitespace-nowrap text-muted-foreground">
                      {fmtDateTime(p.paid_at ?? p.created_at)}
                    </TableCell>
                    <TableCell>
                      {p.plan_name} · {tp(p.billing_period)} · {p.provider}
                      {p.promo_code && (
                        <span className="ml-1 text-xs text-muted-foreground">
                          ({p.promo_code}, −{p.percent_off}%)
                        </span>
                      )}
                    </TableCell>
                    <TableCell>
                      <Badge variant={p.status === 'paid' ? 'default' : 'secondary'}>{p.status}</Badge>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{formatMoney(p.amount, p.currency)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {/* Ledger */}
      <Card>
        <CardHeader>
          <CardTitle>{tb('historyTitle')}</CardTitle>
          <CardDescription>{tb('historyDesc')}</CardDescription>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          {transactions.length === 0 ? (
            <p className="text-sm text-muted-foreground">{tb('noTransactions')}</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{tb('when')}</TableHead>
                  <TableHead>{tb('type')}</TableHead>
                  <TableHead>{tb('details')}</TableHead>
                  <TableHead className="text-right">{tb('amount')}</TableHead>
                  <TableHead className="text-right">{tb('balanceAfter')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {transactions.map((x) => (
                  <TableRow key={x.id}>
                    <TableCell className="whitespace-nowrap text-muted-foreground">
                      {fmtDateTime(x.created_at)}
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline">{tb(`kind.${x.kind}`)}</Badge>
                    </TableCell>
                    <TableCell className="max-w-xs truncate" title={x.description ?? undefined}>
                      {x.description || '—'}
                    </TableCell>
                    <TableCell
                      className={`text-right tabular-nums ${Number(x.amount) < 0 ? 'text-foreground' : 'text-status-good'}`}
                    >
                      {Number(x.amount) > 0 ? '+' : ''}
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

      {/* Suspend dialog */}
      <Dialog open={suspendOpen} onOpenChange={(o) => !o && !busy && setSuspendOpen(false)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('suspendTitle', { name: account.name })}</DialogTitle>
            <DialogDescription>{t('suspendBody')}</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="detail-suspend-reason" className="text-muted-foreground">
              {t('reasonLabel')}
            </Label>
            <Textarea
              id="detail-suspend-reason"
              value={reason}
              maxLength={SUSPEND_REASON_MAX}
              onChange={(e) => setReason(e.target.value)}
              placeholder={t('reasonPlaceholder')}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={() => setSuspendOpen(false)}>
              {t('cancel')}
            </Button>
            <Button
              variant="destructive"
              disabled={busy}
              onClick={async () => {
                const ok = await run(
                  `/api/platform/accounts/${account.id}`,
                  'PATCH',
                  { suspended: true, reason: reason.trim() || undefined },
                  t('suspendedToast', { name: account.name }),
                );
                if (ok) setSuspendOpen(false);
              }}
            >
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              {t('confirmSuspend')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Top-up / deduction dialog */}
      <Dialog open={walletKind !== null} onOpenChange={(o) => !o && !busy && setWalletKind(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {walletKind === 'topup' ? tb('topUpTitle', { name: account.name }) : tb('deductTitle', { name: account.name })}
            </DialogTitle>
            <DialogDescription>
              {tb('currentBalance', { balance: formatMoney(billing.wallet_balance, cur) })}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="wallet-amount" className="text-muted-foreground">
                {tb('amountIn', { currency: cur })}
              </Label>
              <Input
                id="wallet-amount"
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="0.00"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="wallet-note" className="text-muted-foreground">
                {walletKind === 'deduction' ? tb('noteRequired') : tb('noteOptional')}
              </Label>
              <Input
                id="wallet-note"
                value={note}
                maxLength={200}
                onChange={(e) => setNote(e.target.value)}
                placeholder={walletKind === 'topup' ? tb('topUpNotePlaceholder') : tb('deductNotePlaceholder')}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={() => setWalletKind(null)}>
              {t('cancel')}
            </Button>
            <Button
              disabled={busy || !amount.trim() || (walletKind === 'deduction' && !note.trim())}
              onClick={async () => {
                const ok = await run(
                  `/api/platform/accounts/${account.id}/wallet`,
                  'POST',
                  { kind: walletKind, amount: amount.trim(), note: note.trim() || undefined },
                  walletKind === 'topup' ? tb('toppedUp') : tb('deducted'),
                );
                if (ok) setWalletKind(null);
              }}
            >
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              {walletKind === 'topup' ? tb('topUp') : tb('deduct')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function BackLink({ label }: { label: string }) {
  return (
    <Link
      href="/admin/clients"
      className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
    >
      <ArrowLeft className="h-4 w-4" />
      {label}
    </Link>
  );
}
