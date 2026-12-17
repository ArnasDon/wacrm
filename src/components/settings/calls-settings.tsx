'use client';

import { useCallback, useEffect, useState } from 'react';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { useAuth } from '@/hooks/use-auth';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { SettingsPanelHead } from './settings-panel-head';

interface Schedule {
  weekdays: number[] | null;
  work_start: string | null;
  work_end: string | null;
  pause_until: string | null;
  available_until: string | null;
}

interface CompanySettings {
  distribution_enabled: boolean;
  outbound_enabled: boolean;
  transcription_enabled: boolean;
  priority_seconds: number;
  callback_minutes: number;
  timezone: string;
  weekdays: number[];
  work_start: string;
  work_end: string;
}

interface Hours {
  weekdays: number[];
  work_start: string;
  work_end: string;
}

const DAYS = [1, 2, 3, 4, 5, 6, 7];
const PAUSES = [15, 30, 60, 'next_shift'] as const;
const selectClass =
  'h-9 w-full rounded-lg border border-border bg-muted px-2.5 text-sm';

async function request(url: string, method: string, body: unknown) {
  const response = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok)
    throw Object.assign(new Error(`HTTP ${response.status}`), {
      status: response.status,
    });
}

function HoursFields({
  value,
  onChange,
}: {
  value: Hours;
  onChange: (hours: Hours) => void;
}) {
  const t = useTranslations('Settings.calls');
  const locale = useLocale();
  // 5 January 2026 is a Monday, so day N of the week is the 4th plus N.
  const dayName = new Intl.DateTimeFormat(locale, {
    weekday: 'short',
    timeZone: 'UTC',
  });
  return (
    <div className="space-y-3">
      <fieldset>
        <legend className="mb-1.5 text-sm">{t('weekdays')}</legend>
        <div className="flex flex-wrap gap-1.5">
          {DAYS.map((day) => {
            const on = value.weekdays.includes(day);
            return (
              <button
                key={day}
                type="button"
                aria-pressed={on}
                onClick={() =>
                  onChange({
                    ...value,
                    weekdays: on
                      ? value.weekdays.filter((item) => item !== day)
                      : [...value.weekdays, day].sort(),
                  })
                }
                className={`min-h-9 rounded-md px-3 text-xs font-medium capitalize ${on ? 'bg-primary-soft text-primary' : 'bg-muted text-muted-foreground'}`}
              >
                {dayName.format(new Date(Date.UTC(2026, 0, 4 + day)))}
              </button>
            );
          })}
        </div>
      </fieldset>
      <div className="grid max-w-sm grid-cols-2 gap-3">
        <label className="text-sm">
          {t('from')}
          <Input
            type="time"
            required
            value={value.work_start}
            onChange={(event) =>
              onChange({ ...value, work_start: event.target.value })
            }
          />
        </label>
        <label className="text-sm">
          {t('to')}
          <Input
            type="time"
            required
            value={value.work_end}
            onChange={(event) =>
              onChange({ ...value, work_end: event.target.value })
            }
          />
        </label>
      </div>
      {(!value.weekdays.length || value.work_start >= value.work_end) && (
        <p role="alert" className="text-destructive text-sm">
          {t('invalidHours')}
        </p>
      )}
    </div>
  );
}

function Availability({ company }: { company: Hours }) {
  const t = useTranslations('Settings.calls');
  const format = useFormatter();
  const [state, setState] = useState<{
    schedule: Schedule | null;
    availableNow: boolean;
  } | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [own, setOwn] = useState<Hours | null>(null);

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await fetch('/api/calls/availability', {
        cache: 'no-store',
        signal,
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      if (signal?.aborted) return;
      setState(data);
      setFailed(false);
      const saved = data.schedule as Schedule | null;
      setOwn(
        saved?.weekdays && saved.work_start && saved.work_end
          ? {
              weekdays: saved.weekdays,
              work_start: saved.work_start.slice(0, 5),
              work_end: saved.work_end.slice(0, 5),
            }
          : null
      );
    } catch {
      if (!signal?.aborted) setFailed(true);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- state is set after the request resolves
    void load(controller.signal);
    // A pause or a shift can end while the page is open.
    const timer = setInterval(() => void load(controller.signal), 60_000);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [load]);

  async function change(body: object) {
    setBusy(true);
    try {
      await request('/api/calls/availability', 'PATCH', body);
      await load();
      toast.success(t('saved'));
    } catch (error) {
      toast.error(
        t(
          (error as { status?: number }).status === 409
            ? 'noNextShift'
            : 'saveFailed'
        )
      );
    } finally {
      setBusy(false);
    }
  }

  const time = (value: string) =>
    format.dateTime(new Date(value), {
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  const future = (value?: string | null) =>
    value && new Date(value) > new Date() ? value : null;
  const paused = future(state?.schedule?.pause_until);
  const extra = future(state?.schedule?.available_until);

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('myAvailability')}</CardTitle>
        <CardDescription>{t('myAvailabilityDescription')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {failed && (
          <p role="alert" className="text-destructive text-sm">
            {t('loadFailed')}
          </p>
        )}
        {state && (
          <p
            role="status"
            className="flex items-center gap-2 text-sm font-medium"
          >
            <span
              className={`size-2 rounded-full ${state.availableNow ? 'bg-success' : 'bg-muted-foreground'}`}
            />
            {paused
              ? t('pausedUntil', { time: time(paused) })
              : extra
                ? t('availableUntil', { time: time(extra) })
                : t(state.availableNow ? 'available' : 'offShift')}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          {PAUSES.map((duration) => (
            <Button
              key={duration}
              type="button"
              size="sm"
              variant="outline"
              disabled={busy || !state}
              onClick={() => void change({ mode: 'pause', duration })}
            >
              {duration === 'next_shift'
                ? t('pauseNextShift')
                : t('pauseMinutes', { minutes: duration })}
            </Button>
          ))}
          {(paused || extra) && (
            <Button
              type="button"
              size="sm"
              disabled={busy}
              onClick={() => void change({ mode: 'automatic' })}
            >
              {t('followSchedule')}
            </Button>
          )}
          {state && !state.availableNow && !paused && (
            <Button
              type="button"
              size="sm"
              disabled={busy}
              onClick={() => void change({ mode: 'available' })}
            >
              {t('goOnline')}
            </Button>
          )}
        </div>
        {state && (
          <form
            className="space-y-3 border-t pt-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (own) void change({ mode: 'schedule', ...own });
            }}
          >
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={own !== null}
                disabled={busy}
                onChange={(event) => {
                  if (event.target.checked) setOwn(company);
                  else if (state.schedule?.weekdays)
                    void change({ mode: 'workspace_schedule' });
                  else setOwn(null);
                }}
              />
              {t('ownSchedule')}
            </label>
            {own && (
              <>
                <HoursFields value={own} onChange={setOwn} />
                <Button
                  type="submit"
                  size="sm"
                  disabled={
                    busy ||
                    !own.weekdays.length ||
                    own.work_start >= own.work_end
                  }
                >
                  {t('save')}
                </Button>
              </>
            )}
          </form>
        )}
      </CardContent>
    </Card>
  );
}

function CompanyCalls({ initial }: { initial: CompanySettings }) {
  const t = useTranslations('Settings.calls');
  const { isOwner } = useAuth();
  const [values, setValues] = useState(initial);
  const [busy, setBusy] = useState(false);
  const zones = Intl.supportedValuesOf('timeZone');
  if (!zones.includes(values.timezone)) zones.unshift(values.timezone);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      await request('/api/calls/settings', 'PUT', {
        ...values,
        transcription_enabled: isOwner && values.transcription_enabled,
      });
      toast.success(t('saved'));
    } catch (error) {
      const status = (error as { status?: number }).status;
      toast.error(
        t(
          status === 403
            ? 'outsidePilot'
            : status === 409
              ? 'noLine'
              : 'saveFailed'
        )
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('company')}</CardTitle>
        <CardDescription>{t('companyDescription')}</CardDescription>
      </CardHeader>
      <CardContent>
        <form className="space-y-5" onSubmit={save}>
          {(
            [
              'distribution_enabled',
              'outbound_enabled',
              'transcription_enabled',
            ] as const
          )
            .filter((key) => isOwner || key !== 'transcription_enabled')
            .map((key) => (
              <label key={key} className="flex items-start gap-3 text-sm">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={values[key]}
                  onChange={(event) =>
                    setValues({ ...values, [key]: event.target.checked })
                  }
                />
                <span>
                  <span className="font-medium">{t(key)}</span>
                  <span className="text-muted-foreground block">
                    {t(`${key}_hint`)}
                  </span>
                </span>
              </label>
            ))}
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="text-sm">
              {t('prioritySeconds')}
              <Input
                type="number"
                required
                min={0}
                max={25}
                value={values.priority_seconds}
                onChange={(event) =>
                  setValues({
                    ...values,
                    priority_seconds: event.target.valueAsNumber || 0,
                  })
                }
              />
            </label>
            <label className="text-sm">
              {t('callbackMinutes')}
              <Input
                type="number"
                required
                min={5}
                max={480}
                value={values.callback_minutes}
                onChange={(event) =>
                  setValues({
                    ...values,
                    callback_minutes: event.target.valueAsNumber || 0,
                  })
                }
              />
            </label>
            <label className="text-sm">
              {t('timezone')}
              <select
                className={selectClass}
                value={values.timezone}
                onChange={(event) =>
                  setValues({ ...values, timezone: event.target.value })
                }
              >
                {zones.map((zone) => (
                  <option key={zone}>{zone}</option>
                ))}
              </select>
            </label>
          </div>
          <HoursFields
            value={values}
            onChange={(hours) => setValues({ ...values, ...hours })}
          />
          <Button
            type="submit"
            disabled={
              busy ||
              !values.weekdays.length ||
              values.work_start >= values.work_end
            }
          >
            {t('save')}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

export function CallsSettings() {
  const t = useTranslations('Settings.calls');
  const [data, setData] = useState<{
    connected: boolean;
    control: boolean;
    configure: boolean;
    settings: CompanySettings;
  } | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    void fetch('/api/calls/settings', {
      cache: 'no-store',
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const body = await response.json();
        const saved = body.settings as CompanySettings | null;
        setData({
          ...body,
          settings: {
            distribution_enabled: false,
            outbound_enabled: false,
            transcription_enabled: false,
            priority_seconds: 15,
            callback_minutes: 30,
            weekdays: [1, 2, 3, 4, 5],
            timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
            ...saved,
            work_start: saved?.work_start.slice(0, 5) ?? '09:00',
            work_end: saved?.work_end.slice(0, 5) ?? '18:00',
          },
        });
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, []);

  return (
    <section className="max-w-3xl space-y-4">
      <SettingsPanelHead title={t('title')} description={t('description')} />
      {failed && (
        <p role="alert" className="text-destructive text-sm">
          {t('loadFailed')}
        </p>
      )}
      {data && !data.connected && (
        <p role="status" className="rounded-lg border p-4 text-sm">
          {t('noLine')}
        </p>
      )}
      {data?.connected &&
        data.control &&
        (data.settings.distribution_enabled ? (
          <Availability company={data.settings} />
        ) : (
          <p className="text-muted-foreground rounded-lg border p-4 text-sm">
            {t('distributionOff')}
          </p>
        ))}
      {data?.connected && data.configure && (
        <CompanyCalls initial={data.settings} />
      )}
    </section>
  );
}
