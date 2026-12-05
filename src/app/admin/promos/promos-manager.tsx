'use client';

import { useCallback, useEffect, useState } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Copy, Loader2, Pencil, Plus, TicketPercent } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  PROMO_APPLIES_TO,
  type BillingPlan,
  type PromoCode,
  type PromoAppliesTo,
} from '@/lib/platform/types';

interface Draft {
  id: string | null;
  code: string;
  description: string;
  percent_off: string;
  applies_to: PromoAppliesTo;
  /** Empty = every plan. */
  plan_ids: string[];
  max_redemptions: string;
  /** yyyy-mm-dd, or '' for no expiry. */
  expires_on: string;
  is_active: boolean;
}

const PRESETS = [20, 50, 100];

const emptyDraft = (): Draft => ({
  id: null,
  code: '',
  description: '',
  percent_off: '20',
  applies_to: 'both',
  plan_ids: [],
  max_redemptions: '',
  expires_on: '',
  is_active: true,
});

const toDraft = (p: PromoCode): Draft => ({
  id: p.id,
  code: p.code,
  description: p.description ?? '',
  percent_off: String(p.percent_off),
  applies_to: p.applies_to,
  plan_ids: p.plan_ids ?? [],
  max_redemptions: p.max_redemptions ? String(p.max_redemptions) : '',
  expires_on: p.expires_at ? p.expires_at.slice(0, 10) : '',
  is_active: p.is_active,
});

function promoState(p: PromoCode): 'active' | 'off' | 'expired' | 'usedUp' {
  if (!p.is_active) return 'off';
  if (p.expires_at && new Date(p.expires_at) <= new Date()) return 'expired';
  if (p.max_redemptions !== null && p.redemption_count >= p.max_redemptions) return 'usedUp';
  return 'active';
}

/** /admin/promos — discount codes clients enter when they subscribe. */
export function PromosManager() {
  const t = useTranslations('Platform.promos');
  const format = useFormatter();
  const [promos, setPromos] = useState<PromoCode[] | null>(null);
  const [plans, setPlans] = useState<BillingPlan[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    const [promoRes, planRes] = await Promise.all([
      fetch('/api/platform/promos'),
      fetch('/api/platform/plans'),
    ]);
    const promoBody = await promoRes.json().catch(() => ({}));
    const planBody = await planRes.json().catch(() => ({}));
    if (!promoRes.ok) {
      toast.error(promoBody.error || t('loadFailed'));
      setPromos([]);
      return;
    }
    setPromos(promoBody.promos as PromoCode[]);
    if (planRes.ok) setPlans(planBody.plans as BillingPlan[]);
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  const planName = (id: string) => plans.find((p) => p.id === id)?.name ?? '—';


  async function save() {
    if (!draft) return;
    setSaving(true);
    try {
      const editable = {
        description: draft.description,
        plan_ids: draft.plan_ids.length ? draft.plan_ids : null,
        max_redemptions: draft.max_redemptions.trim() ? Number(draft.max_redemptions) : null,
        // End of the chosen day, local time.
        expires_at: draft.expires_on ? new Date(`${draft.expires_on}T23:59:59`).toISOString() : null,
        is_active: draft.is_active,
        applies_to: draft.applies_to,
      };
      const payload = draft.id
        ? editable
        : {
            ...editable,
            code: draft.code,
            percent_off: Number(draft.percent_off),
          };
      const res = await fetch(draft.id ? `/api/platform/promos/${draft.id}` : '/api/platform/promos', {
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

  async function toggleActive(p: PromoCode, is_active: boolean) {
    const res = await fetch(`/api/platform/promos/${p.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ is_active }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast.error(body.error || t('saveFailed'));
      return;
    }
    setPromos((list) => list?.map((x) => (x.id === p.id ? (body.promo as PromoCode) : x)) ?? null);
  }

  function copy(code: string) {
    void navigator.clipboard?.writeText(code).then(() => toast.success(t('copied', { code })));
  }

  const togglePlan = (id: string) =>
    setDraft((d) =>
      d
        ? {
            ...d,
            plan_ids: d.plan_ids.includes(id) ? d.plan_ids.filter((x) => x !== id) : [...d.plan_ids, id],
          }
        : d,
    );

  const isNew = draft?.id === null;
  const pct = Number(draft?.percent_off);
  const canSave =
    !!draft &&
    (!isNew ||
      (/^[A-Za-z0-9_-]{3,32}$/.test(draft.code.trim()) &&
        Number.isInteger(pct) &&
        pct >= 1 &&
        pct <= 100));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-foreground">{t('title')}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{t('description')}</p>
        </div>
        <Button onClick={() => setDraft(emptyDraft())}>
          <Plus className="h-4 w-4" />
          {t('newPromo')}
        </Button>
      </div>

      {promos === null ? (
        <div className="flex h-48 items-center justify-center">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        </div>
      ) : promos.length === 0 ? (
        <div className="flex h-48 flex-col items-center justify-center rounded-xl border border-dashed border-border bg-muted/40 text-center">
          <TicketPercent className="h-8 w-8 text-muted-foreground" />
          <p className="mt-3 text-sm font-medium text-foreground">{t('emptyTitle')}</p>
          <p className="mt-1 max-w-sm text-sm text-muted-foreground">{t('emptyBody')}</p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border bg-card">
          <table className="w-full text-sm">
            <thead className="border-b border-border bg-muted/50 text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-4 py-2.5 font-medium">{t('colCode')}</th>
                <th className="px-4 py-2.5 font-medium">{t('colDiscount')}</th>
                <th className="px-4 py-2.5 font-medium">{t('colPlans')}</th>
                <th className="px-4 py-2.5 font-medium">{t('colUsed')}</th>
                <th className="px-4 py-2.5 font-medium">{t('colExpires')}</th>
                <th className="px-4 py-2.5 font-medium">{t('colStatus')}</th>
                <th className="px-4 py-2.5" />
              </tr>
            </thead>
            <tbody>
              {promos.map((p) => {
                const state = promoState(p);
                return (
                  <tr key={p.id} className="border-b border-border last:border-0">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono font-semibold text-foreground">{p.code}</span>
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          aria-label={t('copy')}
                          onClick={() => copy(p.code)}
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                      {p.description && (
                        <p className="mt-0.5 text-xs text-muted-foreground">{p.description}</p>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <p className="font-semibold tabular-nums text-foreground">
                        {t('percentOff', { percent: p.percent_off })}
                      </p>
                      <p className="text-xs text-muted-foreground">{t(`appliesTo.${p.applies_to}`)}</p>
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">
                      {p.plan_ids?.length ? p.plan_ids.map(planName).join(', ') : t('allPlans')}
                    </td>
                    <td className="px-4 py-3 tabular-nums text-foreground">
                      {p.max_redemptions
                        ? t('usedOf', { used: p.redemption_count, max: p.max_redemptions })
                        : p.redemption_count}
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">
                      {p.expires_at
                        ? format.dateTime(new Date(p.expires_at), { dateStyle: 'medium' })
                        : t('never')}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <Switch
                          checked={p.is_active}
                          aria-label={t('activeLabel')}
                          onCheckedChange={(v) => void toggleActive(p, v)}
                        />
                        <Badge variant={state === 'active' ? 'default' : 'secondary'}>
                          {t(`state.${state}`)}
                        </Badge>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={t('edit')}
                        onClick={() => setDraft(toDraft(p))}
                      >
                        <Pencil className="h-4 w-4" />
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <Dialog open={draft !== null} onOpenChange={(o) => !o && !saving && setDraft(null)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{isNew ? t('newTitle') : t('editTitle')}</DialogTitle>
            <DialogDescription>{isNew ? t('formDesc') : t('editDesc')}</DialogDescription>
          </DialogHeader>
          {draft && (
            <div className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="promo-code">{t('code')}</Label>
                <Input
                  id="promo-code"
                  value={draft.code}
                  disabled={!isNew}
                  maxLength={32}
                  className="font-mono uppercase"
                  placeholder="LAUNCH50"
                  onChange={(e) =>
                    setDraft({ ...draft, code: e.target.value.toUpperCase().replace(/\s/g, '') })
                  }
                />
                {isNew && <p className="text-xs text-muted-foreground">{t('codeHint')}</p>}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="promo-pct">{t('percent')}</Label>
                <div className="flex flex-wrap items-center gap-2">
                  {PRESETS.map((n) => (
                    <Button
                      key={n}
                      type="button"
                      size="sm"
                      disabled={!isNew}
                      variant={draft.percent_off === String(n) ? 'default' : 'outline'}
                      onClick={() => setDraft({ ...draft, percent_off: String(n) })}
                    >
                      {n}%
                    </Button>
                  ))}
                  <Input
                    id="promo-pct"
                    inputMode="numeric"
                    className="w-24"
                    disabled={!isNew}
                    value={draft.percent_off}
                    onChange={(e) =>
                      setDraft({ ...draft, percent_off: e.target.value.replace(/\D/g, '').slice(0, 3) })
                    }
                  />
                  <span className="text-sm text-muted-foreground">%</span>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label>{t('appliesToLabel')}</Label>
                <Select
                  value={draft.applies_to}
                  onValueChange={(v) => setDraft({ ...draft, applies_to: v as PromoAppliesTo })}
                >
                  <SelectTrigger className="w-full sm:w-72">
                    <SelectValue>{t(`appliesTo.${draft.applies_to}`)}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {PROMO_APPLIES_TO.map((a) => (
                      <SelectItem key={a} value={a}>
                        {t(`appliesTo.${a}`)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">{t('appliesToHint')}</p>
              </div>

              <div className="space-y-1.5">
                <Label>{t('plansLabel')}</Label>
                <p className="text-xs text-muted-foreground">{t('plansHint')}</p>
                <div className="flex flex-wrap gap-2">
                  {plans.map((p) => (
                    <Button
                      key={p.id}
                      type="button"
                      size="sm"
                      variant={draft.plan_ids.includes(p.id) ? 'default' : 'outline'}
                      onClick={() => togglePlan(p.id)}
                    >
                      {p.name}
                    </Button>
                  ))}
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="promo-max">{t('maxRedemptions')}</Label>
                  <Input
                    id="promo-max"
                    inputMode="numeric"
                    placeholder={t('unlimited')}
                    value={draft.max_redemptions}
                    onChange={(e) =>
                      setDraft({ ...draft, max_redemptions: e.target.value.replace(/\D/g, '').slice(0, 7) })
                    }
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="promo-expires">{t('expiresOn')}</Label>
                  <Input
                    id="promo-expires"
                    type="date"
                    value={draft.expires_on}
                    onChange={(e) => setDraft({ ...draft, expires_on: e.target.value })}
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="promo-desc">{t('note')}</Label>
                <Input
                  id="promo-desc"
                  value={draft.description}
                  maxLength={200}
                  placeholder={t('notePlaceholder')}
                  onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                />
              </div>

              <label className="flex items-center gap-2 text-sm text-foreground">
                <Switch
                  checked={draft.is_active}
                  onCheckedChange={(v) => setDraft({ ...draft, is_active: v })}
                />
                {t('activeLabel')}
              </label>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" disabled={saving} onClick={() => setDraft(null)}>
              {t('cancel')}
            </Button>
            <Button disabled={saving || !canSave} onClick={() => void save()}>
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              {t('save')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
