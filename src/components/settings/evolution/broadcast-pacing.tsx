'use client';

// AG LABS: pace of broadcasts on WhatsApp connected by QR code. The queue
// worker (/api/aglabs/broadcast-queue) waits a random pause between two
// messages and stops at a daily cap; this card edits those three values
// on whatsapp_config (see supabase/migrations/9002).
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Gauge, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/use-auth';

const pt = {
  title: 'Ritmo dos disparos',
  description:
    'Uma mensagem por vez, com pausa aleatória e limite diário. Devagar protege o número.',
  minDelay: 'Pausa mín. (s)',
  maxDelay: 'Pausa máx. (s)',
  dailyLimit: 'Limite/dia',
  // AG LABS: with the daily cap, how long a full day's sends take is
  // the useful number ("257/hour" with a 200/day cap misleads).
  estimate: (perHour: number, daily: number, duration: string) =>
    daily <= perHour
      ? `Cerca de ${perHour} por hora: as ${daily} do dia saem em uns ${duration}.`
      : `Cerca de ${perHour} por hora: as ${daily} do dia levam uns ${duration}.`,
  save: 'Salvar',
  saved: 'Ritmo dos disparos salvo',
  invalid:
    'Use pausa mínima de pelo menos 3 s, máxima entre a mínima e 600 s, e limite diário entre 1 e 5000.',
  failed: 'Não foi possível salvar. Tente de novo.',
};
const en: typeof pt = {
  title: 'Broadcast pace',
  description:
    'One message at a time, with a random pause and a daily cap. Going slowly protects the number.',
  minDelay: 'Min pause (s)',
  maxDelay: 'Max pause (s)',
  dailyLimit: 'Daily limit',
  estimate: (perHour: number, daily: number, duration: string) =>
    `About ${perHour} per hour: the day's ${daily} take about ${duration}.`,
  save: 'Save',
  saved: 'Broadcast pace saved',
  invalid:
    'Use a minimum pause of at least 3 s, a maximum between the minimum and 600 s, and a daily limit between 1 and 5000.',
  failed: "Couldn't save. Try again.",
};
const copy = process.env.NEXT_PUBLIC_APP_LOCALE === 'pt' ? pt : en;

type Pacing = { min: number; max: number; daily: number };

export function isValidPacing(p: Pacing): boolean {
  return (
    Number.isInteger(p.min) &&
    Number.isInteger(p.max) &&
    Number.isInteger(p.daily) &&
    p.min >= 3 &&
    p.max >= p.min &&
    p.max <= 600 &&
    p.daily >= 1 &&
    p.daily <= 5000
  );
}

export function BroadcastPacing() {
  const { accountId } = useAuth();
  const [form, setForm] = useState<Record<keyof Pacing, string> | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!accountId) return;
    let cancelled = false;
    void createClient()
      .from('whatsapp_config')
      .select(
        'aglabs_broadcast_min_delay_s, aglabs_broadcast_max_delay_s, aglabs_broadcast_daily_limit'
      )
      .eq('account_id', accountId)
      .maybeSingle()
      .then(({ data }) => {
        if (cancelled || !data) return;
        const row = data as Record<string, number>;
        setForm({
          min: String(row.aglabs_broadcast_min_delay_s ?? 8),
          max: String(row.aglabs_broadcast_max_delay_s ?? 20),
          daily: String(row.aglabs_broadcast_daily_limit ?? 200),
        });
      });
    return () => {
      cancelled = true;
    };
  }, [accountId]);

  if (!form) return null;

  const values: Pacing = {
    min: Number(form.min),
    max: Number(form.max),
    daily: Number(form.daily),
  };
  const valid = isValidPacing(values);
  const perHour = valid ? Math.round(3600 / ((values.min + values.max) / 2)) : null;
  const dayMinutes = valid ? Math.round((values.daily * (values.min + values.max)) / 2 / 60) : 0;
  const duration =
    dayMinutes < 60
      ? `${Math.max(dayMinutes, 1)} min`
      : `${Math.floor(dayMinutes / 60)} h${dayMinutes % 60 ? ` ${dayMinutes % 60} min` : ''}`;

  async function save() {
    if (!accountId) return;
    if (!valid) {
      toast.error(copy.invalid);
      return;
    }
    setSaving(true);
    const { error } = await createClient()
      .from('whatsapp_config')
      .update({
        aglabs_broadcast_min_delay_s: values.min,
        aglabs_broadcast_max_delay_s: values.max,
        aglabs_broadcast_daily_limit: values.daily,
      } as never)
      .eq('account_id', accountId);
    setSaving(false);
    if (error) toast.error(copy.failed);
    else toast.success(copy.saved);
  }

  const field = (key: keyof Pacing, label: string, max: number) => (
    <div className="min-w-0 space-y-1.5">
      <Label htmlFor={`pacing-${key}`} className="whitespace-nowrap text-xs">
        {label}
      </Label>
      <Input
        id={`pacing-${key}`}
        type="number"
        inputMode="numeric"
        min={key === 'daily' ? 1 : 3}
        max={max}
        value={form[key]}
        onChange={(e) => setForm({ ...form, [key]: e.target.value })}
      />
    </div>
  );

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Gauge className="size-4" />
          {copy.title}
        </CardTitle>
        <CardDescription>{copy.description}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="grid grid-cols-3 gap-2">
          {field('min', copy.minDelay, 600)}
          {field('max', copy.maxDelay, 600)}
          {field('daily', copy.dailyLimit, 5000)}
        </div>
        <div className="flex items-center justify-between gap-3">
          <p className={valid ? 'text-muted-foreground text-xs' : 'text-destructive text-xs'}>
            {valid && perHour ? copy.estimate(perHour, values.daily, duration) : copy.invalid}
          </p>
          <Button onClick={save} disabled={saving || !valid} size="sm">
            {saving && <Loader2 className="size-4 animate-spin" />}
            {copy.save}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
