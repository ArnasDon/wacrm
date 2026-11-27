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
import { RadioIcon as Radio, PlusIcon as Plus, CircleNotchIcon as Loader2, PaperPlaneTiltIcon, ChecksIcon, EyeIcon, ArrowBendUpLeftIcon, ArrowUpRightIcon, ArrowRightIcon, WarningIcon } from "@phosphor-icons/react";
import { Card, CardContent } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { IconTile, PageHeader, PanelHeader, StatStrip, ViewTabs } from '@/components/page/parts';
import { percentOf, summarizeBroadcasts } from '@/lib/broadcast-summary';
import { SelectCells, SelectHead, TABLE_CARD, useRowSelection } from '@/components/page/table-bits';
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
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const totals = useMemo(() => summarizeBroadcasts(broadcasts), [broadcasts]);
  const shown = useMemo(
    () => (view === 'all' ? broadcasts : broadcasts.filter((b) => b.status === view)),
    [broadcasts, view],
  );
  const selected = shown.find((b) => b.id === selectedId) ?? shown[0] ?? null;
  const sel = useRowSelection(shown.map((b) => b.id));

  // Wide screens show the side summary; narrow ones go straight to the report.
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
        icon={PaperPlaneTiltIcon}
        title={t('title')}
        meta={t('metaCount', { count: broadcasts.length, sending: totals.byStatus.sending ?? 0 })}
        actions={
          <GatedButton
            canAct={canCreate}
            gateReason={tGate('reasons.createBroadcasts')}
            onClick={() => router.push('/broadcasts/new')}
          >
            <Plus />
            {t('newBroadcast')}
          </GatedButton>
        }
      />

      <StatStrip
        items={[
          { icon: PaperPlaneTiltIcon, tone: 'blue', label: t('statSent'), value: totals.recipients.toLocaleString(), aside: t('statAcross', { count: broadcasts.length }) },
          { icon: ChecksIcon, tone: 'outline', label: t('statDelivered'), value: `${percentOf(totals.delivered, totals.recipients)}%`, aside: totals.delivered.toLocaleString() },
          { icon: EyeIcon, tone: 'green', label: t('statRead'), value: `${percentOf(totals.read, totals.delivered)}%`, aside: totals.read.toLocaleString() },
          { icon: ArrowBendUpLeftIcon, tone: 'orange', label: t('statReplied'), value: `${percentOf(totals.replied, totals.delivered)}%`, aside: totals.replied.toLocaleString() },
        ]}
      />

      {broadcasts.length === 0 ? (
        <Card>
          <Empty className="py-14">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Radio />
              </EmptyMedia>
              <EmptyTitle>{t('noBroadcastsYet')}</EmptyTitle>
              <EmptyDescription>{t('createFirst')}</EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <GatedButton
                canAct={canCreate}
                gateReason={tGate('reasons.createBroadcasts')}
                onClick={() => router.push('/broadcasts/new')}
              >
                <Plus />
                {t('newBroadcast')}
              </GatedButton>
            </EmptyContent>
          </Empty>
        </Card>
      ) : (
        <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_22rem]">
          <div className={TABLE_CARD}>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2.5">
              <ViewTabs
                value={view}
                onChange={setView}
                items={VIEWS.map((v) => ({
                  value: v,
                  label: v === 'all' ? t('viewAll') : tStatus(v),
                  count: v === 'all' ? broadcasts.length : totals.byStatus[v] ?? 0,
                }))}
              />
            </div>
            <Table>
              <TableHeader>
                <TableRow className="border-border hover:bg-transparent">
                  <SelectHead sel={sel} />
                  <TableHead className="text-muted-foreground">{t('table.name')}</TableHead>
                  <TableHead className="hidden text-right text-muted-foreground sm:table-cell">{t('table.recipients')}</TableHead>
                  <TableHead className="hidden text-muted-foreground lg:table-cell">{t('table.read')}</TableHead>
                  <TableHead className="text-muted-foreground">{t('table.status')}</TableHead>
                  <TableHead className="hidden text-muted-foreground sm:table-cell">{t('table.date')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {shown.map((broadcast, i) => {
                  const status = getBroadcastStatus(broadcast.status);
                  const read = percentOf(broadcast.read_count, broadcast.delivered_count);
                  return (
                    <TableRow
                      key={broadcast.id}
                      data-state={broadcast.id === selected?.id ? 'selected' : undefined}
                      className="cursor-pointer border-border hover:bg-muted/50 data-[state=selected]:bg-muted"
                      onClick={() => openRow(broadcast.id)}
                    >
                      <SelectCells sel={sel} id={broadcast.id} index={i} label={broadcast.name} />
                      <TableCell>
                        <div className="flex items-center gap-3">
                          <IconTile icon={PaperPlaneTiltIcon} />
                          <div className="min-w-0">
                            <p className="truncate font-medium text-foreground">{broadcast.name}</p>
                            <p className="truncate text-xs text-muted-foreground">{broadcast.template_name}</p>
                          </div>
                        </div>
                      </TableCell>
                      <TableCell className="hidden text-right text-muted-foreground tabular-nums sm:table-cell">
                        {broadcast.total_recipients.toLocaleString()}
                      </TableCell>
                      <TableCell className="hidden lg:table-cell">
                        <div className="flex items-center gap-2">
                          <span className="w-9 text-right text-xs tabular-nums text-foreground">{read}%</span>
                          <Progress value={read} className="w-20" aria-label={t('table.read')} />
                        </div>
                      </TableCell>
                      <TableCell>
                        <span className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-medium ${status.classes}`}>
                          <span className="size-1.5 rounded-full bg-current opacity-70" />
                          {tStatus(status.label)}
                        </span>
                      </TableCell>
                      <TableCell className="hidden text-muted-foreground sm:table-cell">
                        {new Date(broadcast.scheduled_at ?? broadcast.created_at).toLocaleDateString()}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
            {shown.length === 0 && (
              <p className="px-4 py-10 text-center text-sm text-muted-foreground">{t('viewEmpty')}</p>
            )}
          </div>

          {selected && <CampaignSide broadcast={selected} onOpen={() => router.push(`/broadcasts/${selected.id}`)} />}
        </div>
      )}
    </div>
  );
}

const VIEWS = ['all', 'sending', 'scheduled', 'sent', 'draft', 'failed'] as const;
type View = (typeof VIEWS)[number];

/** Right-hand summary of the selected campaign: the delivery funnel and what failed. */
function CampaignSide({ broadcast: b, onOpen }: { broadcast: Broadcast; onOpen: () => void }) {
  const t = useTranslations('Broadcasts.page');
  const tStatus = useTranslations('Broadcasts.status');
  const status = getBroadcastStatus(b.status);
  const steps = [
    { label: tStatus('sent'), value: b.sent_count, of: b.total_recipients },
    { label: tStatus('delivered'), value: b.delivered_count, of: b.total_recipients },
    { label: tStatus('read'), value: b.read_count, of: b.total_recipients },
    { label: tStatus('replied'), value: b.replied_count, of: b.total_recipients },
  ];
  return (
    <Card className="gap-0 py-0 xl:sticky xl:top-0">
      <PanelHeader
        icon={PaperPlaneTiltIcon}
        title={b.name}
        action={
          <Button variant="ghost" size="icon-sm" onClick={onOpen} aria-label={t('openReport')}>
            <ArrowUpRightIcon />
          </Button>
        }
      />
      <CardContent className="space-y-4 p-4">
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 font-medium ${status.classes}`}>
            <span className="size-1.5 rounded-full bg-current opacity-70" />
            {tStatus(status.label)}
          </span>
          <span>{b.template_name}</span>
          <span>·</span>
          <span>{new Date(b.scheduled_at ?? b.created_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</span>
        </div>
        <div>
          <p className="text-xs text-muted-foreground">{t('table.recipients')}</p>
          <p className="font-heading text-3xl font-medium tabular-nums">{b.total_recipients.toLocaleString()}</p>
        </div>
        <div className="space-y-3">
          {steps.map((s) => (
            <div key={s.label}>
              <div className="mb-1 flex items-baseline justify-between text-sm">
                <span className="text-foreground">{s.label}</span>
                <span className="tabular-nums text-muted-foreground">
                  <span className="font-medium text-foreground">{s.value.toLocaleString()}</span> · {percentOf(s.value, s.of)}%
                </span>
              </div>
              <Progress value={percentOf(s.value, s.of)} aria-label={s.label} />
            </div>
          ))}
        </div>
        {b.failed_count > 0 && (
          <div className="rounded-md border border-status-critical/25 bg-status-critical/8 p-3 text-sm">
            <p className="flex items-center gap-1.5 font-medium text-status-critical">
              <WarningIcon className="size-4" />
              {t('failedCount', { count: b.failed_count })}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">{t('failedHint')}</p>
          </div>
        )}
        <Button variant="outline" className="w-full" onClick={onOpen}>
          {t('openReport')}
          <ArrowRightIcon />
        </Button>
      </CardContent>
    </Card>
  );
}
