'use client';

import { useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Check, CreditCard, FlaskConical, Loader2, TicketPercent } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { offeredPeriods, periodPrice } from '@/lib/billing/cycle';
import { formatMoney } from '@/lib/billing/money';
import type { BillingState } from '@/lib/billing/state';
import type { BillingPeriod, PlanQuote } from '@/lib/platform/types';
import { cn } from '@/lib/utils';

interface CheckoutOrder {
  payment_id: string;
  mode: 'live' | 'dummy';
  order_id: string;
  amount_minor: number;
  currency: string;
  key_id: string | null;
  business_name: string;
  quote: PlanQuote;
}

type RazorpayCtor = new (options: Record<string, unknown>) => { open: () => void };

function loadRazorpay(): Promise<RazorpayCtor> {
  const w = window as unknown as { Razorpay?: RazorpayCtor };
  if (w.Razorpay) return Promise.resolve(w.Razorpay);
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://checkout.razorpay.com/v1/checkout.js';
    s.onload = () => (w.Razorpay ? resolve(w.Razorpay) : reject(new Error('Razorpay unavailable')));
    s.onerror = () => reject(new Error('Razorpay unavailable'));
    document.body.appendChild(s);
  });
}

/**
 * Pay for a plan: the first subscription (sign-up) or the next cycle.
 * Pick the plan and period, enter a promo code, then pay through
 * Razorpay (a test dialog in dummy mode). A 100% code activates at once.
 */
export function Checkout({
  state,
  mode,
  onPaid,
}: {
  state: BillingState;
  mode: 'subscribe' | 'renew';
  onPaid: () => void;
}) {
  const t = useTranslations('Billing.checkout');
  const tp = useTranslations('Billing.period');
  const cur = state.currency;
  const plans = useMemo(
    () =>
      mode === 'renew' && state.plan && !state.plans.some((p) => p.id === state.plan!.id)
        ? [state.plan, ...state.plans]
        : state.plans,
    [mode, state.plan, state.plans],
  );
  const sellable = plans.filter((p) => offeredPeriods(p, cur).length > 0);

  const [planId, setPlanId] = useState<string | null>(
    (mode === 'renew' ? state.plan?.id : null) ?? sellable[0]?.id ?? null,
  );
  const plan = sellable.find((p) => p.id === planId) ?? null;
  const periods = plan ? offeredPeriods(plan, cur) : [];
  const [periodChoice, setPeriodChoice] = useState<BillingPeriod | null>(
    mode === 'renew' ? state.period : null,
  );
  const period: BillingPeriod | null =
    periodChoice && periods.includes(periodChoice) ? periodChoice : (periods[0] ?? null);

  const [phone, setPhone] = useState(state.billingPhone ? `+${state.billingPhone}` : '');
  const [code, setCode] = useState('');
  const [quote, setQuote] = useState<PlanQuote | null>(null);
  const [codeError, setCodeError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [paying, setPaying] = useState(false);
  const [dummyOrder, setDummyOrder] = useState<CheckoutOrder | null>(null);

  const price = plan && period ? (periodPrice(plan, period, cur) ?? 0) : 0;
  const applied = quote?.ok && quote.percent_off ? quote : null;
  const total = applied?.total ?? price;
  const needsPhone = !state.billingPhone || mode === 'subscribe';

  function resetQuote() {
    setQuote(null);
    setCodeError(null);
  }

  async function applyCode() {
    if (!planId || !period || !code.trim()) return;
    setChecking(true);
    setCodeError(null);
    try {
      const res = await fetch('/api/billing/quote', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ plan_id: planId, period, code }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body.quote?.ok) {
        setQuote(null);
        setCodeError(body.error || t('codeFailed'));
        return;
      }
      setQuote(body.quote as PlanQuote);
    } catch {
      setCodeError(t('codeFailed'));
    } finally {
      setChecking(false);
    }
  }

  async function verify(payload: Record<string, unknown>) {
    const res = await fetch('/api/billing/checkout/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const body = await res.json().catch(() => ({}));
    if (res.ok && body.status === 'paid') {
      toast.success(mode === 'renew' ? t('renewed') : t('activated'));
      onPaid();
      return;
    }
    toast.error(body.error || t('paymentFailed'));
  }

  async function pay() {
    if (!planId || !period) return;
    setPaying(true);
    try {
      const res = await fetch('/api/billing/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          plan_id: planId,
          period,
          code: applied ? code : undefined,
          phone: needsPhone ? phone : undefined,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(body.error || t('paymentFailed'));
        return;
      }
      if (body.status === 'paid') {
        toast.success(mode === 'renew' ? t('renewed') : t('activated'));
        onPaid();
        return;
      }
      const order = body as CheckoutOrder;
      if (order.mode === 'dummy') {
        setDummyOrder(order);
        return;
      }
      const Razorpay = await loadRazorpay();
      new Razorpay({
        key: order.key_id,
        order_id: order.order_id,
        amount: order.amount_minor,
        currency: order.currency,
        name: order.business_name,
        description: `${order.quote.plan_name ?? ''} · ${period ? tp(period) : ''}`,
        handler: (r: Record<string, string>) =>
          void verify({
            payment_id: order.payment_id,
            razorpay_order_id: r.razorpay_order_id,
            razorpay_payment_id: r.razorpay_payment_id,
            razorpay_signature: r.razorpay_signature,
          }),
      }).open();
    } catch {
      toast.error(t('paymentFailed'));
    } finally {
      setPaying(false);
    }
  }

  async function finishDummy(simulate: 'success' | 'failure') {
    const order = dummyOrder;
    if (!order) return;
    setPaying(true);
    try {
      await verify({ payment_id: order.payment_id, simulate });
    } finally {
      setPaying(false);
      setDummyOrder(null);
    }
  }

  if (sellable.length === 0) {
    return <p className="text-sm text-muted-foreground">{t('noPlans')}</p>;
  }

  return (
    <div className="space-y-5">
      {mode === 'subscribe' ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {sellable.map((p) => {
            const selected = p.id === planId;
            const first = offeredPeriods(p, cur)[0];
            return (
              <button
                key={p.id}
                type="button"
                aria-pressed={selected}
                onClick={() => {
                  setPlanId(p.id);
                  resetQuote();
                }}
                className={cn(
                  'rounded-lg border px-4 py-3 text-left transition-colors',
                  selected ? 'border-primary bg-primary/5 ring-1 ring-primary' : 'border-border hover:bg-muted/50',
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="font-medium text-foreground">{p.name}</p>
                  {selected && <Check className="h-4 w-4 text-primary" />}
                </div>
                <p className="mt-1 text-sm tabular-nums text-muted-foreground">
                  {t('fromPrice', {
                    price: formatMoney(periodPrice(p, first, cur) ?? 0, cur),
                    period: tp(first),
                  })}
                </p>
                {p.description && <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{p.description}</p>}
              </button>
            );
          })}
        </div>
      ) : (
        <div className="space-y-1.5">
          <Label>{t('plan')}</Label>
          <Select
            value={planId ?? ''}
            onValueChange={(v) => {
              setPlanId(String(v));
              resetQuote();
            }}
          >
            <SelectTrigger className="w-64">
              <SelectValue>{plan?.name ?? ''}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {sellable.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {p.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}

      {plan && (
        <div className="space-y-1.5">
          <Label>{t('billingPeriod')}</Label>
          <div className="flex flex-wrap gap-2">
            {periods.map((p) => (
              <Button
                key={p}
                type="button"
                variant={p === period ? 'default' : 'outline'}
                onClick={() => {
                  setPeriodChoice(p);
                  resetQuote();
                }}
              >
                {tp(p)} · {formatMoney(periodPrice(plan, p, cur) ?? 0, cur)}
              </Button>
            ))}
          </div>
        </div>
      )}

      {needsPhone && (
        <div className="space-y-1.5">
          <Label htmlFor="billing-phone">{t('phone')}</Label>
          <Input
            id="billing-phone"
            type="tel"
            className="max-w-sm"
            placeholder="+91 98765 43210"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
          />
          <p className="text-xs text-muted-foreground">{t('phoneHint')}</p>
        </div>
      )}

      <div className="space-y-1.5">
        <Label htmlFor="checkout-code">{t('codeLabel')}</Label>
        <div className="flex max-w-sm gap-2">
          <Input
            id="checkout-code"
            value={code}
            maxLength={32}
            className="font-mono uppercase"
            placeholder={t('codePlaceholder')}
            onChange={(e) => {
              setCode(e.target.value.toUpperCase().replace(/\s/g, ''));
              resetQuote();
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void applyCode();
            }}
          />
          <Button variant="outline" disabled={checking || !code.trim() || !period} onClick={() => void applyCode()}>
            {checking ? <Loader2 className="h-4 w-4 animate-spin" /> : t('apply')}
          </Button>
        </div>
        {codeError && <p className="text-sm text-destructive">{codeError}</p>}
        {applied && (
          <p className="flex items-center gap-1.5 text-sm text-emerald-700 dark:text-emerald-400">
            <TicketPercent className="h-4 w-4" />
            {t('codeApplied', { code: applied.promo_code ?? code, percent: applied.percent_off ?? 0 })}
          </p>
        )}
      </div>

      {plan && period && (
        <div className="max-w-sm space-y-1 rounded-lg border border-border bg-muted/40 px-4 py-3 text-sm">
          <Row label={t('price', { period: tp(period) })} value={formatMoney(price, cur)} />
          {applied && (
            <Row
              label={t('discount', { percent: applied.percent_off ?? 0 })}
              value={`− ${formatMoney(applied.discount ?? 0, cur)}`}
            />
          )}
          <div className="border-t border-border pt-1">
            <Row label={t('dueNow')} value={formatMoney(total, cur)} strong />
          </div>
        </div>
      )}

      {state.paymentsMode === 'dummy' && total > 0 && (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <FlaskConical className="h-3.5 w-3.5" />
          {t('dummyNote')}
        </p>
      )}

      <Button
        size="lg"
        disabled={!plan || !period || paying || (needsPhone && !phone.trim())}
        onClick={() => void pay()}
      >
        {paying ? <Loader2 className="h-4 w-4 animate-spin" /> : <CreditCard className="h-4 w-4" />}
        {total === 0 ? t('activateFree') : t('pay', { amount: formatMoney(total, cur) })}
      </Button>

      <Dialog open={dummyOrder !== null} onOpenChange={(o) => !o && !paying && setDummyOrder(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{t('dummyTitle')}</DialogTitle>
            <DialogDescription>{t('dummyBody')}</DialogDescription>
          </DialogHeader>
          {dummyOrder && (
            <div className="rounded-lg border border-border px-4 py-3 text-center">
              <p className="text-xs text-muted-foreground">Razorpay · {dummyOrder.order_id}</p>
              <p className="mt-1 text-2xl font-semibold tabular-nums text-foreground">
                {formatMoney(dummyOrder.amount_minor / 100, dummyOrder.currency === 'USD' ? 'USD' : 'INR')}
              </p>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" disabled={paying} onClick={() => void finishDummy('failure')}>
              {t('dummyFail')}
            </Button>
            <Button disabled={paying} onClick={() => void finishDummy('success')}>
              {paying && <Loader2 className="h-4 w-4 animate-spin" />}
              {t('dummySucceed')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={cn('flex items-center justify-between gap-4 tabular-nums', strong && 'font-semibold text-foreground')}>
      <span>{label}</span>
      <span>{value}</span>
    </div>
  );
}
