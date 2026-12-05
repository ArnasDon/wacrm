'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Loader2, Package, Pencil, Plus } from 'lucide-react';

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
import { periodPrice, priceField } from '@/lib/billing/cycle';
import { formatMoney } from '@/lib/billing/money';
import {
  BILLING_PERIODS,
  PLAN_PERIOD_PRICE_FIELDS,
  type BillingPlan,
} from '@/lib/platform/types';

type PlanWithUsage = BillingPlan & { client_count: number };

const MSG_KEYS = [
  'msg_marketing_inr',
  'msg_marketing_usd',
  'msg_utility_inr',
  'msg_utility_usd',
  'msg_authentication_inr',
  'msg_authentication_usd',
] as const;
const PRICE_KEYS = [...PLAN_PERIOD_PRICE_FIELDS, ...MSG_KEYS] as const;
type PriceKey = (typeof PRICE_KEYS)[number];

interface Draft {
  id: string | null;
  name: string;
  description: string;
  is_active: boolean;
  /** Period prices: '' = period not offered. Message prices: '' = 0. */
  prices: Record<PriceKey, string>;
}

const emptyDraft = (): Draft => ({
  id: null,
  name: '',
  description: '',
  is_active: true,
  prices: Object.fromEntries(PRICE_KEYS.map((k) => [k, ''])) as Record<PriceKey, string>,
});

const toDraft = (p: BillingPlan): Draft => ({
  id: p.id,
  name: p.name,
  description: p.description ?? '',
  is_active: p.is_active,
  prices: Object.fromEntries(
    PRICE_KEYS.map((k) => [k, p[k] === null || p[k] === undefined ? '' : String(Number(p[k]))]),
  ) as Record<PriceKey, string>,
});

/** /admin/plans — the plans you sell: a price per period, and per-message prices. */
export function PlansManager() {
  const t = useTranslations('Platform.plans');
  const [plans, setPlans] = useState<PlanWithUsage[] | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch('/api/platform/plans');
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast.error(body.error || t('loadFailed'));
      setPlans([]);
      return;
    }
    setPlans(body.plans as PlanWithUsage[]);
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  async function save() {
    if (!draft) return;
    setSaving(true);
    try {
      const payload = {
        name: draft.name,
        description: draft.description,
        is_active: draft.is_active,
        ...Object.fromEntries(PLAN_PERIOD_PRICE_FIELDS.map((k) => [k, draft.prices[k].trim() || null])),
        ...Object.fromEntries(MSG_KEYS.map((k) => [k, draft.prices[k].trim() || '0'])),
      };
      const res = await fetch(draft.id ? `/api/platform/plans/${draft.id}` : '/api/platform/plans', {
        method: draft.id ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(body.error || t('saveFailed'));
        return;
      }
      toast.success(draft.id ? t('updated') : t('created'));
      setDraft(null);
      await load();
    } catch {
      toast.error(t('saveFailed'));
    } finally {
      setSaving(false);
    }
  }

  const setPrice = (k: PriceKey, v: string) =>
    setDraft((d) => (d ? { ...d, prices: { ...d.prices, [k]: v } } : d));
  const anyPeriod = draft ? PLAN_PERIOD_PRICE_FIELDS.some((k) => draft.prices[k].trim() !== '') : false;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-foreground">{t('title')}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{t('description')}</p>
        </div>
        <Button onClick={() => setDraft(emptyDraft())}>
          <Plus className="h-4 w-4" />
          {t('newPlan')}
        </Button>
      </div>

      {plans === null ? (
        <div className="flex h-48 items-center justify-center">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        </div>
      ) : plans.length === 0 ? (
        <div className="flex h-48 flex-col items-center justify-center rounded-xl border border-dashed border-border bg-muted/40 text-center">
          <Package className="h-8 w-8 text-muted-foreground" />
          <p className="mt-3 text-sm font-medium text-foreground">{t('emptyTitle')}</p>
          <p className="mt-1 max-w-sm text-sm text-muted-foreground">{t('emptyBody')}</p>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {plans.map((p) => (
            <Card key={p.id} className={p.is_active ? '' : 'opacity-70'}>
              <CardHeader>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <CardTitle>{p.name}</CardTitle>
                    <CardDescription>{t('clients', { count: p.client_count })}</CardDescription>
                  </div>
                  <div className="flex items-center gap-1">
                    {!p.is_active && <Badge variant="secondary">{t('inactive')}</Badge>}
                    <Button variant="ghost" size="icon-sm" aria-label={t('edit')} onClick={() => setDraft(toDraft(p))}>
                      <Pencil className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-3 text-sm">
                {p.description && <p className="text-muted-foreground">{p.description}</p>}
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-muted-foreground">
                      <th className="py-1 text-left font-normal">{t('subscription')}</th>
                      <th className="py-1 text-right font-normal">INR</th>
                      <th className="py-1 text-right font-normal">USD</th>
                    </tr>
                  </thead>
                  <tbody className="tabular-nums">
                    {BILLING_PERIODS.map((period) => {
                      const inr = periodPrice(p, period, 'INR');
                      const usd = periodPrice(p, period, 'USD');
                      if (inr === null && usd === null) return null;
                      return (
                        <tr key={period} className="border-t border-border">
                          <td className="py-1 text-foreground">{t(`period.${period}`)}</td>
                          <td className="py-1 text-right">{inr === null ? '—' : formatMoney(inr, 'INR')}</td>
                          <td className="py-1 text-right">{usd === null ? '—' : formatMoney(usd, 'USD')}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-muted-foreground">
                      <th className="py-1 text-left font-normal">{t('perMessage')}</th>
                      <th className="py-1 text-right font-normal">INR</th>
                      <th className="py-1 text-right font-normal">USD</th>
                    </tr>
                  </thead>
                  <tbody className="tabular-nums">
                    {(['marketing', 'utility', 'authentication'] as const).map((c) => (
                      <tr key={c} className="border-t border-border">
                        <td className="py-1 text-foreground">{t(`category.${c}`)}</td>
                        <td className="py-1 text-right">{formatMoney(p[`msg_${c}_inr`], 'INR', 4)}</td>
                        <td className="py-1 text-right">{formatMoney(p[`msg_${c}_usd`], 'USD', 4)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Dialog open={draft !== null} onOpenChange={(o) => !o && !saving && setDraft(null)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{draft?.id ? t('editTitle') : t('newTitle')}</DialogTitle>
            <DialogDescription>{t('formDesc')}</DialogDescription>
          </DialogHeader>
          {draft && (
            <div className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="plan-name">{t('name')}</Label>
                <Input
                  id="plan-name"
                  value={draft.name}
                  maxLength={80}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                  placeholder={t('namePlaceholder')}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="plan-desc">{t('descriptionLabel')}</Label>
                <Textarea
                  id="plan-desc"
                  value={draft.description}
                  maxLength={500}
                  onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                />
              </div>

              <div className="space-y-2">
                <p className="text-sm font-medium text-foreground">{t('subscriptionPrice')}</p>
                <p className="text-xs text-muted-foreground">{t('subscriptionPriceHint')}</p>
                {BILLING_PERIODS.map((period) => (
                  <div key={period} className="grid grid-cols-[1fr_1fr_1fr] items-end gap-3">
                    <p className="pb-2 text-sm text-foreground">{t(`period.${period}`)}</p>
                    <PriceInput
                      label="INR (₹)"
                      placeholder="—"
                      value={draft.prices[priceField(period, 'INR')]}
                      onChange={(v) => setPrice(priceField(period, 'INR'), v)}
                    />
                    <PriceInput
                      label="USD ($)"
                      placeholder="—"
                      value={draft.prices[priceField(period, 'USD')]}
                      onChange={(v) => setPrice(priceField(period, 'USD'), v)}
                    />
                  </div>
                ))}
              </div>

              <div className="space-y-2">
                <p className="text-sm font-medium text-foreground">{t('messagePrices')}</p>
                <p className="text-xs text-muted-foreground">{t('messagePricesHint')}</p>
                {(['marketing', 'utility', 'authentication'] as const).map((c) => (
                  <div key={c} className="grid grid-cols-[1fr_1fr_1fr] items-end gap-3">
                    <p className="pb-2 text-sm text-foreground">{t(`category.${c}`)}</p>
                    <PriceInput
                      label="INR"
                      value={draft.prices[`msg_${c}_inr`]}
                      onChange={(v) => setPrice(`msg_${c}_inr`, v)}
                    />
                    <PriceInput
                      label="USD"
                      value={draft.prices[`msg_${c}_usd`]}
                      onChange={(v) => setPrice(`msg_${c}_usd`, v)}
                    />
                  </div>
                ))}
              </div>

              <label className="flex items-center gap-2 text-sm text-foreground">
                <Switch checked={draft.is_active} onCheckedChange={(v) => setDraft({ ...draft, is_active: v })} />
                {t('activeLabel')}
              </label>
              {!draft.is_active && <p className="text-xs text-muted-foreground">{t('inactiveHint')}</p>}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" disabled={saving} onClick={() => setDraft(null)}>
              {t('cancel')}
            </Button>
            <Button disabled={saving || !draft?.name.trim() || !anyPeriod} onClick={() => void save()}>
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              {t('save')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function PriceInput({
  label,
  value,
  onChange,
  placeholder = '0',
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
}) {
  return (
    <div className="space-y-1">
      <Label className="text-xs text-muted-foreground">{label}</Label>
      <Input inputMode="decimal" value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}
