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
import { PlusIcon as Plus, CircleNotchIcon as Loader2, PaperPlaneTiltIcon, EyeIcon, WarningIcon, UsersIcon, CalendarBlankIcon, ArrowRightIcon, ChatCircleTextIcon, GlobeIcon } from "@phosphor-icons/react";
import { BlockBar, Callout, Chip, EmptyPanel, HeadLabel, IconTile, KeyValues, Marker, PageHeader, Panel, SearchPill, SegmentBar, Segmented, SHEET, StatRow, Toolbar, type Tone } from '@/components/ef';
import { cn } from '@/lib/utils';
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
  const [q, setQ] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const totals = useMemo(() => summarizeBroadcasts(broadcasts), [broadcasts]);
  const shown = useMemo(() => {
    const term = q.trim().toLowerCase();
    return broadcasts.filter(
      (b) =>
        (view === 'all' || b.status === view) &&
        (!term || b.name.toLowerCase().includes(term) || b.template_name.toLowerCase().includes(term)),
    );
  }, [broadcasts, view, q]);
  const sel = useRowSelection(shown.map((b) => b.id));
  const selected = shown.find((b) => b.id === selectedId) ?? shown[0] ?? null;

  // List + detail: wide screens select in place, narrow ones open the report.
  function openRow(id: string) {
    if (window.matchMedia('(min-width: 80rem)').matches) setSelectedId(id);
    else router.push(`/broadcasts/${id}`);
  }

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

      <PageHeader
        title={t('title')}
        context={t('metaCount', { count: broadcasts.length, sending: totals.byStatus.sending ?? 0 })}
        actions={
          <>
            <SearchPill value={q} onChange={setQ} placeholder={t('searchPlaceholder')} className="w-60" />
            <GatedButton canAct={canCreate} gateReason={tGate('reasons.createBroadcasts')} onClick={() => router.push('/broadcasts/new')}>
              <Plus />
              {t('newBroadcast')}
            </GatedButton>
          </>
        }
      />

      <Toolbar>
        <Segmented
          value={view}
          onChange={setView}
          label={t('title')}
          items={VIEWS.map((v) => ({
            value: v,
            label: v === 'all' ? t('viewAll') : tStatus(v),
            count: v === 'all' ? broadcasts.length : totals.byStatus[v] ?? 0,
          }))}
        />
      </Toolbar>

      <StatRow
        items={[
          { label: t('statSent'), value: totals.recipients.toLocaleString(), pill: t('statAcross', { count: broadcasts.length }) },
          { label: t('statDelivered'), value: `${percentOf(totals.delivered, totals.recipients)}%`, pill: totals.delivered.toLocaleString() },
          { label: t('statRead'), value: `${percentOf(totals.read, totals.delivered)}%`, pill: totals.read.toLocaleString() },
          { label: t('statFailed'), value: totals.failed.toLocaleString(), pill: totals.failed > 0 ? t('needsLook') : t('allGood'), pillTone: totals.failed > 0 ? 'bad' : 'good' },
        ]}
      />

      {broadcasts.length === 0 ? (
        <Panel>
          <EmptyPanel
            icon={PaperPlaneTiltIcon}
            title={t('noBroadcastsYet')}
            hint={t('createFirst')}
            action={
              <GatedButton canAct={canCreate} gateReason={tGate('reasons.createBroadcasts')} onClick={() => router.push('/broadcasts/new')}>
                <Plus />
                {t('newBroadcast')}
              </GatedButton>
            }
          />
        </Panel>
      ) : (
        <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_400px]">
          <Panel flush>
            <div className="overflow-x-auto">
              <Table className={SHEET.table}>
                <TableHeader>
                  <TableRow className={SHEET.headRow}>
                    <SelectHead sel={sel} />
                    <TableHead><HeadLabel icon={PaperPlaneTiltIcon}>{t('table.name')}</HeadLabel></TableHead>
                    <TableHead><HeadLabel icon={UsersIcon}>{t('table.recipients')}</HeadLabel></TableHead>
                    <TableHead className="hidden md:table-cell"><HeadLabel icon={EyeIcon}>{t('statRead')}</HeadLabel></TableHead>
                    <TableHead className="hidden lg:table-cell"><HeadLabel icon={WarningIcon}>{t('statFailed')}</HeadLabel></TableHead>
                    <TableHead className="hidden lg:table-cell"><HeadLabel icon={CalendarBlankIcon}>{t('table.date')}</HeadLabel></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {shown.map((b, i) => {
                    const status = getBroadcastStatus(b.status);
                    const on = b.id === selected?.id;
                    return (
                      <TableRow
                        key={b.id}
                        data-state={on || sel.selected.has(b.id) ? 'selected' : undefined}
                        className={cn(SHEET.row, 'cursor-pointer')}
                        onClick={() => openRow(b.id)}
                      >
                        <SelectCells sel={sel} id={b.id} index={i} label={b.name} />
                        <TableCell>
                          <div className="flex items-center gap-3">
                            <IconTile icon={PaperPlaneTiltIcon} size="sm" />
                            <div className="min-w-0">
                              <p className="truncate font-medium">{b.name}</p>
                              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                                <Chip tone={STATUS_TONE[b.status] ?? 'neutral'} dot>{tStatus(status.label)}</Chip>
                                <span className="truncate">{b.template_name}</span>
                              </p>
                            </div>
                          </div>
                        </TableCell>
                        <TableCell className="tabular-nums">{b.total_recipients.toLocaleString()}</TableCell>
                        <TableCell className="hidden md:table-cell"><Marker value={b.read_count} className="bg-accent-blue" /></TableCell>
                        <TableCell className={cn('hidden tabular-nums lg:table-cell', b.failed_count > 0 && 'text-status-critical')}>
                          {b.failed_count > 0 ? b.failed_count.toLocaleString() : '—'}
                        </TableCell>
                        <TableCell className="hidden text-muted-foreground tabular-nums lg:table-cell">
                          {new Date(b.scheduled_at ?? b.created_at).toLocaleDateString([], { month: 'short', day: 'numeric' })}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
            {shown.length === 0 && <p className="px-4 py-12 text-center text-sm text-muted-foreground">{t('viewEmpty')}</p>}
          </Panel>

          {selected && <CampaignDetail b={selected} onOpen={() => router.push(`/broadcasts/${selected.id}`)} />}
        </div>
      )}
      <SelectionBar sel={sel} />
    </div>
  );
}

const VIEWS = ['all', 'sending', 'scheduled', 'sent', 'draft', 'failed'] as const;
type View = (typeof VIEWS)[number];

const STATUS_TONE: Partial<Record<Broadcast['status'], Tone>> = {
  sent: 'good',
  sending: 'blue',
  scheduled: 'orange',
  failed: 'bad',
  draft: 'neutral',
};

/** Right-hand live detail of the selected campaign (list + detail layout). */
function CampaignDetail({ b, onOpen }: { b: Broadcast; onOpen: () => void }) {
  const t = useTranslations('Broadcasts.page');
  const td = useTranslations('Broadcasts.detail');
  const tStatus = useTranslations('Broadcasts.status');
  return (
    <div className="space-y-6 xl:sticky xl:top-0">
      <Panel
        icon={PaperPlaneTiltIcon}
        title={b.name}
        action={<Chip tone={STATUS_TONE[b.status] ?? 'neutral'} dot>{tStatus(getBroadcastStatus(b.status).label)}</Chip>}
      >
        <p className="text-sm text-muted-foreground">{td('heroLabel')}</p>
        <p className="mt-1 flex items-baseline gap-2">
          <span className="text-[38px] leading-none font-light tabular-nums">{b.delivered_count.toLocaleString()}</span>
          <span className="text-lg text-muted-foreground">{td('heroOf', { total: b.total_recipients.toLocaleString() })}</span>
        </p>
        <div className="mt-4">
          <BlockBar value={b.delivered_count} of={b.total_recipients} bad={b.failed_count} blocks={30} label={td('heroLabel')} />
        </div>
        <div className="mt-5 border-t border-line pt-4">
          <SegmentBar
            label={t('byStage')}
            parts={[
              { label: tStatus('read'), value: Math.max(0, b.read_count - b.replied_count), className: 'bg-accent-blue' },
              { label: tStatus('replied'), value: b.replied_count, className: 'bg-accent-orange' },
              { label: tStatus('failed'), value: b.failed_count, className: 'bg-status-critical' },
            ]}
          />
        </div>
        <div className="mt-5 border-t border-line pt-4">
          <KeyValues
            items={[
              { icon: ChatCircleTextIcon, label: td('aboutTemplate'), value: b.template_name },
              { icon: GlobeIcon, label: td('aboutLanguage'), value: b.template_language },
              { icon: CalendarBlankIcon, label: td('factSent'), value: new Date(b.scheduled_at ?? b.created_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) },
            ]}
          />
        </div>
        <Button className="mt-5 w-full" onClick={onOpen}>
          {t('openReport')}
          <ArrowRightIcon />
        </Button>
      </Panel>
      {b.failed_count > 0 && (
        <Callout tone="bad" icon={WarningIcon} title={td('failedAlert', { count: b.failed_count })} action={{ label: t('openReport'), onClick: onOpen }}>
          {td('failedAlertHint')}
        </Callout>
      )}
    </div>
  );
}
