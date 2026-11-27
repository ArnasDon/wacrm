'use client';

import { useEffect, useState, useMemo, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { Broadcast } from '@/types';
import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { RadioIcon as Radio, PlusIcon as Plus, CircleNotchIcon as Loader2, PaperPlaneTiltIcon, ChecksIcon, EyeIcon, ArrowBendUpLeftIcon, WarningIcon, UsersIcon, CalendarBlankIcon } from "@phosphor-icons/react";
import { cn } from '@/lib/utils';
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { percentOf, summarizeBroadcasts } from '@/lib/broadcast-summary';
import { SelectCells, SelectHead, SelectionBar, useRowSelection } from '@/components/page/table-bits';
import { useCan } from '@/hooks/use-can';
import { GatedButton } from '@/components/ui/gated-button';
import { getBroadcastStatus } from '@/lib/broadcast-status';
import { useTranslations } from 'next-intl';

/**
 * Poll cadence while any broadcast is sending. Kept modest so we don't
 * beat on Supabase — the aggregate trigger in migration 003 keeps
 * counts consistent; we just need to surface the freshest snapshot.
 */
const POLL_INTERVAL_MS = 5_000;

export default function BroadcastsPage() {
  const router = useRouter();
  const t = useTranslations('Broadcasts.page');
  const tStatus = useTranslations('Broadcasts.status');
  const tGate = useTranslations('GatedButton');
  const canCreate = useCan('send-messages');
  const [broadcasts, setBroadcasts] = useState<Broadcast[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Used to kick off polling only while something is actively sending.
  const pollTimer = useRef<ReturnType<typeof setInterval> | null>(null);

  async function fetchBroadcasts() {
    try {
      const supabase = createClient();
      const { data, error: fetchError } = await supabase
        .from('broadcasts')
        .select('*')
        .order('created_at', { ascending: false });

      if (fetchError) throw fetchError;
      setBroadcasts(data ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('errorLoad'));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    fetchBroadcasts();
  }, []);

  const anySending = useMemo(
    () => broadcasts.some((b) => b.status === 'sending'),
    [broadcasts],
  );

  useEffect(() => {
    function startPolling() {
      if (pollTimer.current) return;
      pollTimer.current = setInterval(fetchBroadcasts, POLL_INTERVAL_MS);
    }
    function stopPolling() {
      if (!pollTimer.current) return;
      clearInterval(pollTimer.current);
      pollTimer.current = null;
    }

    // Pause polling while the tab is hidden — keeps Supabase cold when
    // the user is away, and ensures a fresh fetch the moment they
    // refocus so they don't see stale data on return.
    function handleVisibilityChange() {
      if (!anySending) return;
      if (document.visibilityState === 'hidden') {
        stopPolling();
      } else {
        fetchBroadcasts();
        startPolling();
      }
    }

    if (anySending && document.visibilityState === 'visible') {
      startPolling();
    } else {
      stopPolling();
    }
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      stopPolling();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [anySending]);

  const [view, setView] = useState<View>('all');
  const totals = useMemo(() => summarizeBroadcasts(broadcasts), [broadcasts]);
  const shown = useMemo(
    () => (view === 'all' ? broadcasts : broadcasts.filter((b) => b.status === view)),
    [broadcasts, view],
  );
  const sel = useRowSelection(shown.map((b) => b.id));
  const stageParts = [
    // Each message counted once: replied is a subset of read.
    { key: 'read', label: tStatus('read'), value: Math.max(0, totals.read - totals.replied), bar: 'bg-sky-600' },
    { key: 'delivered', label: tStatus('delivered'), value: Math.max(0, totals.delivered - totals.read), bar: 'bg-sky-300' },
    { key: 'replied', label: tStatus('replied'), value: totals.replied, bar: 'bg-emerald-500' },
    { key: 'failed', label: tStatus('failed'), value: totals.failed, bar: 'bg-status-critical' },
    { key: 'pending', label: tStatus('pending'), value: Math.max(0, totals.recipients - totals.delivered - totals.failed), bar: 'bg-zinc-300 dark:bg-zinc-600' },
  ];

  if (loading) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-primary" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex h-64 flex-col items-center justify-center gap-2">
        <p className="text-sm text-status-critical">{error}</p>
        <Button variant="outline" onClick={() => window.location.reload()}>
          {t('retry')}
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Top indeterminate progress bar: only visible while a broadcast
          is mid-send. Pure CSS animation so no extra deps. */}
      {anySending && (
        <div
          role="progressbar"
          aria-label={t('broadcastInProgress')}
          className="broadcast-indeterminate fixed inset-x-0 top-0 z-40 h-0.5 overflow-hidden bg-muted"
        >
          <div className="broadcast-indeterminate-bar h-0.5 bg-primary" />
          <style jsx>{`
            .broadcast-indeterminate-bar {
              width: 33%;
              transform: translateX(-100%);
              animation: broadcast-slide 1.6s cubic-bezier(0.4, 0, 0.2, 1)
                infinite;
            }
            @keyframes broadcast-slide {
              0% {
                transform: translateX(-100%);
              }
              100% {
                transform: translateX(400%);
              }
            }
          `}</style>
        </div>
      )}

      {/* One panel, hairline sections (Locally "Balances" ref). */}
      <div className="overflow-hidden rounded-xl bg-card ring-1 ring-foreground/10">
        {/* Title bar */}
        <div className="flex items-center gap-3 border-b border-border px-5 py-3.5">
          <PaperPlaneTiltIcon className="size-5 text-muted-foreground" />
          <h1 className="text-lg font-medium">{t('title')}</h1>
          <div className="ml-auto">
            <GatedButton canAct={canCreate} gateReason={tGate('reasons.createBroadcasts')} onClick={() => router.push('/broadcasts/new')}>
              <Plus />
              {t('newBroadcast')}
            </GatedButton>
          </div>
        </div>

        {/* Views */}
        <div className="flex gap-1 overflow-x-auto border-b border-border px-4 py-2.5">
          {VIEWS.map((v) => {
            const count = v === 'all' ? broadcasts.length : totals.byStatus[v] ?? 0;
            return (
              <button
                key={v}
                type="button"
                onClick={() => setView(v)}
                className={cn(
                  'inline-flex shrink-0 items-center gap-2 rounded-lg px-3 py-1.5 text-[15px] transition-colors',
                  view === v ? 'bg-muted text-foreground ring-1 ring-border' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {v === 'all' ? t('viewAllCampaigns') : tStatus(v)}
                <span className="text-muted-foreground tabular-nums">{count}</span>
              </button>
            );
          })}
        </div>

        {/* Numbers */}
        <div className="grid divide-y divide-border border-b border-border sm:grid-cols-3 sm:divide-x sm:divide-y-0">
          <div className="px-6 py-5">
            <p className="text-[15px] text-muted-foreground">{t('statSent')}</p>
            <p className="mt-1 text-[30px] leading-tight tabular-nums">{totals.recipients.toLocaleString()}</p>
            <p className="mt-1 text-[15px] text-muted-foreground">{t('statAcross', { count: broadcasts.length })}</p>
          </div>
          <div className="px-6 py-5">
            <p className="text-[15px] text-muted-foreground">{t('statRead')}</p>
            <p className="mt-1 text-[30px] leading-tight tabular-nums">{percentOf(totals.read, totals.delivered)}%</p>
            <p className="mt-1 text-[15px] text-muted-foreground">{t('statReadOf', { read: totals.read.toLocaleString(), delivered: totals.delivered.toLocaleString() })}</p>
          </div>
          <div className="px-6 py-5">
            <p className="text-[15px] text-muted-foreground">{t('statFailed')}</p>
            <p className={cn('mt-1 text-[30px] leading-tight tabular-nums', totals.failed > 0 && 'text-status-critical')}>{totals.failed.toLocaleString()}</p>
            <p className="mt-1 text-[15px] text-muted-foreground">{t('statFailedHint')}</p>
          </div>
        </div>

        {/* Delivery by stage */}
        <div className="border-b border-border px-6 py-5">
          <p className="text-[15px] text-muted-foreground">{t('byStage')}</p>
          <div className="mt-3 flex h-3 w-full gap-0.5 overflow-hidden rounded-full bg-muted">
            {stageParts.map((sp) =>
              sp.value > 0 ? <div key={sp.key} className={sp.bar} style={{ flexGrow: sp.value }} title={`${sp.label}: ${sp.value}`} /> : null,
            )}
          </div>
          <div className="mt-4 grid grid-cols-2 gap-y-3 sm:grid-cols-5">
            {stageParts.map((sp) => (
              <div key={sp.key}>
                <p className="flex items-center gap-2 text-[15px] text-muted-foreground">
                  <span className={cn('size-2.5 rounded-[3px]', sp.bar)} />
                  {sp.label}
                </p>
                <p className="mt-0.5 text-lg tabular-nums">{sp.value.toLocaleString()}</p>
              </div>
            ))}
          </div>
        </div>

        {broadcasts.length === 0 ? (
          <Empty className="py-16">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Radio />
              </EmptyMedia>
              <EmptyTitle>{t('noBroadcastsYet')}</EmptyTitle>
              <EmptyDescription>{t('createFirst')}</EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <GatedButton canAct={canCreate} gateReason={tGate('reasons.createBroadcasts')} onClick={() => router.push('/broadcasts/new')}>
                <Plus />
                {t('newBroadcast')}
              </GatedButton>
            </EmptyContent>
          </Empty>
        ) : (
          <div className="overflow-x-auto">
            <Table className="text-[15px]">
              <TableHeader>
                <TableRow className="hover:bg-transparent [&>th]:h-12 [&>th]:border-r [&>th]:border-border [&>th:last-child]:border-r-0">
                  <SelectHead sel={sel} />
                  <TableHead className="text-muted-foreground"><span className="inline-flex items-center gap-2"><PaperPlaneTiltIcon className="size-4" />{t('table.name')}</span></TableHead>
                  <TableHead className="text-muted-foreground"><span className="inline-flex items-center gap-2"><UsersIcon className="size-4" />{t('table.recipients')}</span></TableHead>
                  <TableHead className="hidden text-muted-foreground md:table-cell"><span className="inline-flex items-center gap-2"><ChecksIcon className="size-4" />{t('statDelivered')}</span></TableHead>
                  <TableHead className="hidden text-muted-foreground md:table-cell"><span className="inline-flex items-center gap-2"><EyeIcon className="size-4" />{t('statRead')}</span></TableHead>
                  <TableHead className="hidden text-muted-foreground lg:table-cell"><span className="inline-flex items-center gap-2"><ArrowBendUpLeftIcon className="size-4" />{t('statReplied')}</span></TableHead>
                  <TableHead className="hidden text-muted-foreground lg:table-cell"><span className="inline-flex items-center gap-2"><WarningIcon className="size-4" />{t('statFailed')}</span></TableHead>
                  <TableHead className="text-muted-foreground"><span className="inline-flex items-center gap-2"><CalendarBlankIcon className="size-4" />{t('table.date')}</span></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {shown.map((b, i) => {
                  const status = getBroadcastStatus(b.status);
                  return (
                    <TableRow
                      key={b.id}
                      data-state={sel.selected.has(b.id) ? 'selected' : undefined}
                      className="cursor-pointer [&>td]:h-14 [&>td]:border-r [&>td]:border-border [&>td:last-child]:border-r-0"
                      onClick={() => router.push(`/broadcasts/${b.id}`)}
                    >
                      <SelectCells sel={sel} id={b.id} index={i} label={b.name} />
                      <TableCell>
                        <div className="flex items-center gap-3">
                          <span className={cn('size-6 shrink-0 rounded-md bg-gradient-to-br', chipGradient(b.name))} />
                          <div className="min-w-0">
                            <p className="truncate font-medium text-foreground">{b.name}</p>
                            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                              <span className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-px text-[11px] font-medium ${status.classes}`}>
                                {tStatus(status.label)}
                              </span>
                              {b.template_name}
                            </p>
                          </div>
                        </div>
                      </TableCell>
                      <TableCell className="tabular-nums">{b.total_recipients.toLocaleString()}</TableCell>
                      <TableCell className="hidden md:table-cell"><Marker value={b.delivered_count} cls="bg-sky-300" /></TableCell>
                      <TableCell className="hidden md:table-cell"><Marker value={b.read_count} cls="bg-sky-600" /></TableCell>
                      <TableCell className="hidden lg:table-cell"><Marker value={b.replied_count} cls="bg-emerald-500" /></TableCell>
                      <TableCell className={cn('hidden tabular-nums lg:table-cell', b.failed_count > 0 && 'text-status-critical')}>
                        {b.failed_count > 0 ? b.failed_count.toLocaleString() : '—'}
                      </TableCell>
                      <TableCell className="text-muted-foreground tabular-nums">
                        {new Date(b.scheduled_at ?? b.created_at).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
            {shown.length === 0 && <p className="px-4 py-10 text-center text-sm text-muted-foreground">{t('viewEmpty')}</p>}
          </div>
        )}
      </div>
      <SelectionBar sel={sel} />
    </div>
  );
}

const VIEWS = ['all', 'sending', 'scheduled', 'sent', 'draft', 'failed'] as const;
type View = (typeof VIEWS)[number];

/** Square colour marker + value, or a dash for zero (Locally table cells). */
function Marker({ value, cls }: { value: number; cls: string }) {
  if (!value) return <span className="text-muted-foreground">—</span>;
  return (
    <span className="inline-flex items-center gap-2 tabular-nums">
      <span className={cn('size-2.5 rounded-[3px]', cls)} />
      {value.toLocaleString()}
    </span>
  );
}

const GRADIENTS = [
  'from-pink-400 to-violet-500',
  'from-sky-400 to-indigo-500',
  'from-amber-300 to-pink-500',
  'from-emerald-300 to-sky-500',
  'from-fuchsia-400 to-orange-300',
];
/** Stable per-name gradient chip, like the company marks in the ref. */
function chipGradient(name: string): string {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return GRADIENTS[h % GRADIENTS.length];
}
