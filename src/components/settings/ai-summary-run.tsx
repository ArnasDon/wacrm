'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, Sparkles, Square } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { CLOCK } from '@/lib/i18n/date-locale';
import { useRouteError } from '@/lib/i18n/use-route-error';
import type { SummaryRunStatus } from '@/lib/ai/summary-run';

const POLL_MS = 5_000;
const URL = '/api/ai/summary/run';

type Days = '30' | '90' | 'all';
/** The reasons that have their own words. Anything else is told as a failure. */
const REASONS = ['invalid_key', 'not_configured', 'rate_limited', 'timeout', 'network_error', 'provider_error', 'provider_rejected'] as const;

/**
 * «Generar notas»: asks for the AI notes that are missing or behind and shows
 * how it goes. The work is the server's, so leaving the page does not stop it.
 */
export function AiSummaryRun() {
  const t = useTranslations('Settings.aiConfig.summaryRun');
  const routeError = useRouteError();
  const format = useFormatter();
  const [status, setStatus] = useState<SummaryRunStatus | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const [days, setDays] = useState<Days>('30');
  /** Figures for the chosen period. Null while they are being counted. */
  const [preview, setPreview] = useState<SummaryRunStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const block = useRef<HTMLDivElement>(null);

  const load = useCallback(async (period: Days, signal?: AbortSignal): Promise<SummaryRunStatus | null> => {
    try {
      const response = await fetch(`${URL}?days=${period}`, { cache: 'no-store', signal });
      return response.ok ? await response.json() : null;
    } catch {
      return null;
    }
  }, []);

  const refresh = useCallback(async (signal?: AbortSignal) => {
    const next = await load('30', signal);
    if (signal?.aborted) return;
    setFailed(next === null);
    // A missed reading keeps the last figures: the next one corrects them.
    if (next) setStatus(next);
  }, [load]);

  useEffect(() => {
    const controller = new AbortController();
    void refresh(controller.signal);
    return () => controller.abort();
  }, [refresh]);

  const run = status?.run ?? null;
  const underWay = run !== null && run.pending > 0;
  useEffect(() => {
    if (!underWay) return;
    const controller = new AbortController();
    const tick = () => {
      if (document.visibilityState !== 'hidden') void refresh(controller.signal);
    };
    const timer = setInterval(tick, POLL_MS);
    document.addEventListener('visibilitychange', tick);
    return () => {
      controller.abort();
      clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [underWay, refresh]);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    void load(days, controller.signal).then((next) => {
      if (controller.signal.aborted) return;
      if (next) setPreview(next);
      else {
        toast.error(t('loadFailed'));
        setOpen(false);
      }
    });
    return () => controller.abort();
  }, [open, days, load, t]);

  const ask = async (init: RequestInit) => {
    setBusy(true);
    try {
      const response = await fetch(URL, init);
      const body = await response.json().catch(() => null);
      if (response.ok) {
        setStatus(body);
        setFailed(false);
      } else {
        toast.error(body?.code === 'ai_not_ready' ? t('notReady') : routeError(response, body));
        void refresh();
      }
    } catch {
      toast.error(t('requestFailed'));
    } finally {
      setBusy(false);
      setOpen(false);
      // The button that was pressed is gone: keep the place of the keyboard.
      block.current?.focus();
    }
  };
  const start = () => ask({
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ days: days === 'all' ? null : Number(days) }),
  });
  const stop = () => ask({ method: 'DELETE' });

  const duration = (minutes: number) =>
    minutes < 60 ? t('minutes', { count: minutes }) : t('hours', { count: Math.round(minutes / 60) });
  const pendingNotes = preview ? preview.missing + preview.outdated : 0;
  const finished = run ? run.done + run.failed : 0;
  const total = run ? finished + run.pending : 0;
  const reason = REASONS.find((code) => code === run?.error);

  return (
    <div
      ref={block}
      tabIndex={-1}
      role="group"
      aria-labelledby="ai-summary-run-title"
      className="space-y-3 rounded-md border border-border p-3 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1 basis-60">
          <p id="ai-summary-run-title" className="text-sm font-medium text-foreground">{t('title')}</p>
          <p className="text-xs text-muted-foreground">{t('description')}</p>
        </div>
        {underWay ? (
          <Button type="button" variant="outline" onClick={() => void stop()} disabled={busy || run.state === 'stopping'}>
            {busy || run.state === 'stopping' ? <Loader2 className="animate-spin" /> : <Square />}
            {t(run.state === 'stopping' ? 'stopping' : 'stop')}
          </Button>
        ) : (
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setPreview(null);
              setOpen(true);
            }}
            disabled={status?.ai !== 'ready'}
            aria-describedby={status && status.ai !== 'ready' ? 'ai-summary-run-off' : undefined}
          >
            <Sparkles /> {t('generate')}
          </Button>
        )}
      </div>

      {status && status.ai !== 'ready' && (
        <p id="ai-summary-run-off" className="text-sm text-foreground">{t(`off.${status.ai}`)}</p>
      )}
      {failed && !status && (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
          <p>{t('loadFailed')}</p>
          <Button type="button" variant="outline" size="sm" onClick={() => void refresh()}>{t('retry')}</Button>
        </div>
      )}

      {underWay && (
        <div className="space-y-2">
          <div
            role="progressbar"
            aria-labelledby="ai-summary-run-title"
            aria-valuemin={0}
            aria-valuemax={total}
            aria-valuenow={finished}
            aria-valuetext={t('progress', { done: finished, total })}
            className="h-2 overflow-hidden rounded-full bg-muted"
          >
            <div
              className="h-full rounded-full bg-primary transition-[width] motion-reduce:transition-none"
              style={{ width: `${(finished / total) * 100}%` }}
            />
          </div>
          <p className="text-sm tabular-nums text-foreground">
            {t('counts', { pending: run.pending, done: run.done, failed: run.failed })}
          </p>
          <p className="text-xs text-muted-foreground">
            {run.state === 'stopping' ? t('lastOne') : t('remaining', { time: duration(status!.minutes) })}
          </p>
        </div>
      )}

      {/* Only says when it starts, stops or ends: the figures change every few seconds. */}
      <div role="status" className="text-sm text-foreground">
        {run && underWay && <span className="sr-only">{t(run.state === 'stopping' ? 'lastOne' : 'started')}</span>}
        {run && !underWay && (
          <>
            <p>{t(run.state === 'stopped' ? 'stopped' : 'finished', { done: run.done, cancelled: run.cancelled })}</p>
            {run.failed > 0 && (
              <p className="text-destructive">
                {t('failed', { count: run.failed })} {t(`reasons.${reason ?? 'other'}`)}
              </p>
            )}
            <p className="text-xs text-muted-foreground">
              {t('requestedAt', { date: format.dateTime(new Date(run.startedAt), { day: 'numeric', month: 'short', ...CLOCK }) })}
            </p>
          </>
        )}
      </div>

      <Dialog open={open} onOpenChange={(next) => !busy && setOpen(next)}>
        <DialogContent finalFocus={block}>
          <DialogHeader>
            <DialogTitle>{t('dialogTitle')}</DialogTitle>
            <DialogDescription>{t('dialogDescription')}</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="ai-summary-run-days">{t('period')}</Label>
            <Select
              value={days}
              onValueChange={(value) => {
                setPreview(null);
                setDays(value as Days);
              }}
              disabled={busy}
            >
              <SelectTrigger id="ai-summary-run-days" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="30">{t('days30')}</SelectItem>
                <SelectItem value="90">{t('days90')}</SelectItem>
                <SelectItem value="all">{t('all')}</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div role="status" className="min-h-10 text-sm">
            {preview === null ? (
              <p className="flex items-center gap-2 text-muted-foreground">
                <Loader2 className="size-4 animate-spin" /> {t('counting')}
              </p>
            ) : pendingNotes === 0 ? (
              <p>{t('upToDate')}</p>
            ) : (
              <>
                <p className="font-medium text-foreground">
                  {t('preview', { missing: preview.missing, outdated: preview.outdated })}
                </p>
                <p className="text-muted-foreground">{t('estimate', { time: duration(preview.minutes) })}</p>
              </>
            )}
          </div>
          <DialogFooter>
            <DialogClose render={<Button type="button" variant="outline" disabled={busy} />}>{t('cancel')}</DialogClose>
            <Button type="button" onClick={() => void start()} disabled={busy || pendingNotes === 0}>
              {busy && <Loader2 className="animate-spin" />}
              {t('confirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
