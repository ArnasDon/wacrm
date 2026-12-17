'use client';

import { useEffect, useState } from 'react';
import { Clock, Loader2 } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field } from '@/components/ui/field';
import { useAuth } from '@/hooks/use-auth';
import { CLOCK } from '@/lib/i18n/date-locale';
import { statusErrorKey } from '@/lib/i18n/errors';
import { DEFAULT_TIME_ZONE } from '@/lib/i18n/time-zone';

/** The business's time zone: everyone sees it, owner and admins change it. */
export function TimezoneCard() {
  const t = useTranslations('Settings.timezone');
  const tErrors = useTranslations('Ui.errors');
  const locale = useLocale();
  const { account, canEditSettings, refreshProfile } = useAuth();
  const saved = account?.timezone ?? DEFAULT_TIME_ZONE;
  const [chosen, setChosen] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const selected = chosen ?? saved;

  // The hour there, to recognise the zone by.
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 10_000);
    return () => clearInterval(timer);
  }, []);

  const zones = Intl.supportedValuesOf('timeZone');
  // A browser may not list the saved one under the same name.
  const options = zones.includes(saved) ? zones : [saved, ...zones];

  async function save() {
    setSaving(true);
    const response = await fetch('/api/account/timezone', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ timezone: selected }),
    }).catch(() => null);
    if (response?.ok) {
      await refreshProfile();
      setChosen(null);
      toast.success(t('saved'));
    } else toast.error(tErrors(statusErrorKey(response?.status)));
    setSaving(false);
  }

  return (
    <Card className="mt-4">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-foreground">
          <Clock aria-hidden className="size-4 text-primary" />
          {t('title')}
        </CardTitle>
        <CardDescription className="text-muted-foreground">{t('description')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <Field
          label={t('label')}
          hint={t('now', { time: new Intl.DateTimeFormat(locale, { ...CLOCK, timeZone: selected }).format(now) })}
          className="sm:max-w-xs"
        >
          {(control) => (
            <select
              {...control}
              value={selected}
              disabled={!canEditSettings || saving}
              onChange={(event) => setChosen(event.target.value)}
              className="h-9 w-full min-w-0 rounded-lg border border-input bg-muted px-2.5 text-sm text-foreground outline-none focus:border-ring focus:ring-3 focus:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-60 pointer-coarse:min-h-11"
            >
              {options.map((zone) => (
                <option key={zone} value={zone}>{zone.replaceAll('_', ' ')}</option>
              ))}
            </select>
          )}
        </Field>
        {canEditSettings ? (
          <Button onClick={save} disabled={saving || selected === saved}>
            {saving && <Loader2 aria-hidden className="size-4 animate-spin" />}
            {t('save')}
          </Button>
        ) : (
          <p className="text-xs text-muted-foreground">{t('adminOnly')}</p>
        )}
      </CardContent>
    </Card>
  );
}
