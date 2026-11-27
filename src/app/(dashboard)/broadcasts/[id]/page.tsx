'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { fetchAllPages } from '@/lib/supabase/paged-query';
import { Broadcast, BroadcastRecipient, RecipientStatus, MessageTemplate } from '@/types';
import { Input } from '@/components/ui/input';
import { CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { IconTile, PanelHeader, ViewTabs } from '@/components/page/parts';
import { SelectCells, SelectHead, TABLE_CARD, useRowSelection } from '@/components/page/table-bits';
import { TemplatePhonePreview } from '@/components/broadcasts/template-phone-preview';
import { fallbackTint } from '@/lib/avatar-tint';
import { DotsThreeIcon, MagnifyingGlassIcon, WarningIcon, InfoIcon, ChatCircleTextIcon, PaperPlaneTiltIcon, ListChecksIcon, CheckIcon, ChartBarIcon } from '@phosphor-icons/react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { ArrowLeftIcon as ArrowLeft, CircleNotchIcon as Loader2, DownloadIcon as Download, TrashIcon as Trash2, PlayCircleIcon as PlayCircle, ArrowCounterClockwiseIcon as RotateCcw } from "@phosphor-icons/react";
import { toast } from 'sonner';
import {
  getBroadcastStatus,
  getRecipientStatus,
} from '@/lib/broadcast-status';
import { isBroadcastDeliveryInFlight } from '@/lib/whatsapp/broadcast-delivery-lease';
import { useTranslations } from 'next-intl';
import { Card } from '@/components/ui/card';
import { percentOf } from '@/lib/broadcast-summary';

const RECIPIENT_STATUSES: readonly RecipientStatus[] = [
  'pending',
  'sent',
  'delivered',
  'read',
  'replied',
  'failed',
];

/**
 * CSV export helper — RFC 4180 quoting. Quote every field so
 * commas/newlines/quotes round-trip cleanly.
 */
function toCsv(rows: string[][]): string {
  const escape = (v: string) => `"${v.replace(/"/g, '""')}"`;
  return rows.map((r) => r.map(escape).join(',')).join('\n');
}

function downloadBlob(filename: string, content: string) {
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export default function BroadcastDetailPage() {
  const params = useParams();
  const router = useRouter();
  const t = useTranslations('Broadcasts.detail');
  const tStatus = useTranslations('Broadcasts.status');
  const broadcastId = params.id as string;

  const [broadcast, setBroadcast] = useState<Broadcast | null>(null);
  const [recipients, setRecipients] = useState<BroadcastRecipient[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<RecipientStatus | 'all'>(
    'all',
  );
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [search, setSearch] = useState('');
  const [template, setTemplate] = useState<MessageTemplate | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deliveryInFlight, setDeliveryInFlight] = useState(false);
  const [resumingScope, setResumingScope] = useState<
    'pending' | 'failed' | null
  >(null);

  const fetchData = useCallback(async () => {
    try {
      const supabase = createClient();

      const { data: bc, error: bcError } = await supabase
        .from('broadcasts')
        .select('*')
        .eq('id', broadcastId)
        .single();

      if (bcError) throw bcError;
      setBroadcast(bc);
      const { data: tpl } = await supabase
        .from('message_templates')
        .select('*')
        .eq('name', bc.template_name)
        .eq('language', bc.template_language)
        .maybeSingle();
      setTemplate((tpl as MessageTemplate | null) ?? null);
      setDeliveryInFlight(await isBroadcastDeliveryInFlight(supabase, broadcastId));

      const recs = await fetchAllPages<BroadcastRecipient>((from, to) =>
        supabase
          .from('broadcast_recipients')
          .select('*, contact:contacts(*)')
          .eq('broadcast_id', broadcastId)
          .order('created_at', { ascending: false })
          .order('id')
          .range(from, to),
      );
      setRecipients(recs);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('notFound'));
    } finally {
      setLoading(false);
    }
  }, [broadcastId, t]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const filteredRecipients = useMemo(
    () =>
      statusFilter === 'all'
        ? recipients
        : recipients.filter((r) => r.status === statusFilter),
    [recipients, statusFilter],
  );

  const sel = useRowSelection(filteredRecipients.map((r) => r.id));

  function handleExport() {
    if (!broadcast) return;
    const header = [
      t('table.contact'),
      t('table.phone'),
      t('table.status'),
      t('table.sent'),
      t('table.delivered'),
      t('table.read'),
      t('table.error'),
    ];
    const rows = recipients.map((r) => [
      r.contact?.name ?? '',
      r.contact?.phone ?? '',
      r.status,
      r.sent_at ?? '',
      r.delivered_at ?? '',
      r.read_at ?? '',
      r.error_message ?? '',
    ]);
    const csv = toCsv([header, ...rows]);
    const safeName = broadcast.name.replace(/[^a-z0-9-_]+/gi, '-').toLowerCase();
    downloadBlob(`broadcast-${safeName}-${broadcastId.slice(0, 8)}.csv`, csv);
  }

  /**
   * Hand the leftovers to the server (issue #472).
   *
   * The wizard's send loop lives in the tab that started the campaign,
   * so navigating away strands the rest as 'pending' with the broadcast
   * stuck 'sending'. This is the recovery, and the same call retries
   * failed recipients.
   */
  async function handleResume(scope: 'pending' | 'failed') {
    setResumingScope(scope);
    try {
      const res = await fetch(`/api/whatsapp/broadcast/${broadcastId}/resume`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scope }),
      });
      const payload = await res.json().catch(() => ({}));

      if (!res.ok) {
        toast.error(
          t('toastResumeFailed', {
            error: payload?.error || `HTTP ${res.status}`,
          }),
        );
        return;
      }

      toast.success(
        payload.remaining > 0
          ? t('toastResumeStartedCapped', {
              count: payload.resuming,
              remaining: payload.remaining,
            })
          : t('toastResumeStarted', { count: payload.resuming }),
      );
      // Delivery runs server-side after the 202, so the counts here are
      // a snapshot — reload to pick up the first of it.
      await fetchData();
    } catch (err) {
      toast.error(
        t('toastResumeFailed', {
          error: err instanceof Error ? err.message : t('unknownError'),
        }),
      );
    } finally {
      setResumingScope(null);
    }
  }

  async function handleDelete() {
    setDeleting(true);
    const supabase = createClient();
    // broadcast_recipients cascades on broadcasts.id (migration 001), so a
    // single delete is sufficient — the aggregate trigger in migration 003
    // is defined on broadcast_recipients but fires only on its own row
    // changes, not on a cascaded drop of the parent row.
    const { error: delErr } = await supabase
      .from('broadcasts')
      .delete()
      .eq('id', broadcastId);
    setDeleting(false);
    if (delErr) {
      toast.error(t('toastFailedDelete', { error: delErr.message }));
      return;
    }
    toast.success(t('toastDeleted'));
    router.push('/broadcasts');
  }

  if (loading) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-primary" />
      </div>
    );
  }

  if (error || !broadcast) {
    return (
      <div className="flex h-64 flex-col items-center justify-center gap-2">
        <p className="text-sm text-status-critical">{error ?? t('notFound')}</p>
        <Button variant="outline" onClick={() => router.push('/broadcasts')}>
          {t('backToBroadcasts')}
        </Button>
      </div>
    );
  }

  const status = getBroadcastStatus(broadcast.status);

  const pendingCount = recipients.filter((r) => r.status === 'pending').length;
  const retryableCount = recipients.filter((r) => r.status === 'failed').length;
  // A campaign whose tab went away sits in 'sending' with recipients
  // still pending and nothing left to move them. Name that state rather
  // than leaving a permanently pulsing "sending" badge.
  const isStalled = broadcast.status === 'sending' && pendingCount > 0;


  const counts = recipients.reduce<Partial<Record<RecipientStatus, number>>>((m, r) => {
    m[r.status] = (m[r.status] ?? 0) + 1;
    return m;
  }, {});
  const q = search.trim().toLowerCase();
  const shown = q
    ? filteredRecipients.filter((r) =>
        [r.contact?.name, r.contact?.phone].some((v) => v?.toLowerCase().includes(q)),
      )
    : filteredRecipients;

  return (
    <div className="space-y-6">
      {/* Header: back, name, status, one line of facts, actions */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <Button variant="outline" size="icon" onClick={() => router.push('/broadcasts')} aria-label={t('backToBroadcasts')}>
            <ArrowLeft />
          </Button>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="truncate text-[28px] leading-tight font-normal tracking-tight text-foreground">{broadcast.name}</h1>
              <span className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-medium ${status.classes}`}>
                <span className="size-1.5 rounded-full bg-current opacity-70" />
                {tStatus(status.label)}
              </span>
            </div>
            <p className="mt-1 text-sm text-muted-foreground">
              {t('template', { name: broadcast.template_name })} · {t('createdAt', { date: new Date(broadcast.created_at).toLocaleDateString() })}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" onClick={handleExport} disabled={recipients.length === 0}>
            <Download />
            {t('exportCsv')}
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="outline" size="icon" aria-label={t('moreActions')} />}>
              <DotsThreeIcon />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem
                variant="destructive"
                disabled={broadcast.status === 'sending'}
                onClick={() => setConfirmDelete(true)}
              >
                <Trash2 />
                {t('delete')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {!deliveryInFlight && (pendingCount > 0 || retryableCount > 0) && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-status-warning/30 bg-status-warning/8 p-4">
          <div className="flex items-start gap-3 text-sm">
            <IconTile icon={WarningIcon} tone="warning" />
            <div>
              <p className="font-medium text-foreground">{isStalled ? t('resumeStalledTitle') : t('resumeTitle')}</p>
              <p className="mt-0.5 text-muted-foreground">
                {isStalled ? t('resumeStalledHint', { count: pendingCount }) : t('resumeHint', { count: retryableCount })}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {pendingCount > 0 && (
              <Button onClick={() => handleResume('pending')} disabled={resumingScope !== null}>
                {resumingScope === 'pending' ? <Loader2 className="animate-spin" /> : <PlayCircle />}
                {t('resumePending', { count: pendingCount })}
              </Button>
            )}
            {retryableCount > 0 && (
              <Button variant="outline" onClick={() => handleResume('failed')} disabled={resumingScope !== null}>
                {resumingScope === 'failed' ? <Loader2 className="animate-spin" /> : <RotateCcw />}
                {t('retryFailed', { count: retryableCount })}
              </Button>
            )}
          </div>
        </div>
      )}

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0 space-y-5">
          <DeliveryHero broadcast={broadcast} pending={pendingCount} />
          <StepCards broadcast={broadcast} />

          {/* Recipients */}
          <div className={TABLE_CARD}>
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
              <ViewTabs
                value={statusFilter}
                onChange={setStatusFilter}
                items={[
                  { value: 'all' as const, label: t('allStatuses'), count: recipients.length },
                  ...RECIPIENT_STATUSES.filter((s) => counts[s]).map((s) => ({
                    value: s,
                    label: tStatus(getRecipientStatus(s).label),
                    count: counts[s],
                  })),
                ]}
              />
              <div className="relative w-full sm:w-64">
                <MagnifyingGlassIcon className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('searchRecipients')} className="pl-8" />
              </div>
            </div>
            {shown.length === 0 ? (
              <p className="px-4 py-12 text-center text-sm text-muted-foreground">
                {recipients.length === 0 ? t('noRecipients') : t('noRecipientsFilter')}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <SelectHead sel={sel} />
                      <TableHead className="text-muted-foreground">{t('table.contact')}</TableHead>
                      <TableHead className="text-muted-foreground">{t('table.status')}</TableHead>
                      <TableHead className="hidden text-muted-foreground md:table-cell">{t('table.sent')}</TableHead>
                      <TableHead className="hidden text-muted-foreground lg:table-cell">{t('table.read')}</TableHead>
                      <TableHead className="text-muted-foreground">{t('table.error')}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {shown.map((recipient, i) => {
                      const rStatus = getRecipientStatus(recipient.status);
                      const name = recipient.contact?.name ?? t('unknownContact');
                      return (
                        <TableRow key={recipient.id} data-state={sel.selected.has(recipient.id) ? 'selected' : undefined}>
                          <SelectCells sel={sel} id={recipient.id} index={i} label={name} />
                          <TableCell>
                            <div className="flex items-center gap-2.5">
                              <span className={`flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${fallbackTint(name)}`}>
                                {name.charAt(0).toUpperCase()}
                              </span>
                              <div className="min-w-0">
                                <p className="truncate font-medium text-foreground">{name}</p>
                                <p className="truncate text-xs text-muted-foreground tabular-nums">{recipient.contact?.phone ?? '-'}</p>
                              </div>
                            </div>
                          </TableCell>
                          <TableCell>
                            <span className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-medium ${rStatus.classes}`}>
                              <span className="size-1.5 rounded-full bg-current opacity-70" />
                              {tStatus(rStatus.label)}
                            </span>
                          </TableCell>
                          <TableCell className="hidden text-muted-foreground md:table-cell">
                            {recipient.sent_at ? new Date(recipient.sent_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '-'}
                          </TableCell>
                          <TableCell className="hidden text-muted-foreground lg:table-cell">
                            {recipient.read_at ? new Date(recipient.read_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '-'}
                          </TableCell>
                          <TableCell className="max-w-xs truncate text-xs text-status-critical">{recipient.error_message ?? ''}</TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            )}
            <div className="border-t border-border px-4 py-2.5 text-xs text-muted-foreground">
              {t('recipientsHeader', { filtered: shown.length, total: recipients.length })}
            </div>
          </div>
          {/* Something not right? (Mise) */}
          <Card className="gap-0 py-0">
            <PanelHeader icon={WarningIcon} title={t('fixTitle')} action={<span className="text-xs text-muted-foreground">{t('fixHint')}</span>} />
            <CardContent className="flex flex-wrap gap-2 p-4">
              <Button variant="outline" disabled={retryableCount === 0 || resumingScope !== null} onClick={() => handleResume('failed')}>
                <RotateCcw />
                {t('retryFailed', { count: retryableCount })}
              </Button>
              <Button variant="outline" disabled={pendingCount === 0 || resumingScope !== null || deliveryInFlight} onClick={() => handleResume('pending')}>
                <PlayCircle />
                {t('resumePending', { count: pendingCount })}
              </Button>
              <Button variant="outline" onClick={handleExport} disabled={recipients.length === 0}>
                <Download />
                {t('exportCsv')}
              </Button>
              <Button variant="outline" className="text-destructive" disabled={broadcast.status === 'sending'} onClick={() => setConfirmDelete(true)}>
                <Trash2 />
                {t('delete')}
              </Button>
            </CardContent>
          </Card>
        </div>

        {/* Side: facts + the message itself */}
        <div className="space-y-5 xl:sticky xl:top-0">
          <RateCard broadcast={broadcast} />
          <Card className="gap-0 py-0">
            <PanelHeader icon={InfoIcon} title={t('aboutTitle')} />
            <CardContent className="p-4">
              <dl className="grid grid-cols-[7rem_minmax(0,1fr)] gap-x-3 gap-y-3 text-sm">
                <dt className="text-muted-foreground">{t('table.status')}</dt>
                <dd>{tStatus(status.label)}</dd>
                <dt className="text-muted-foreground">{t('aboutTemplate')}</dt>
                <dd className="truncate">{broadcast.template_name}</dd>
                <dt className="text-muted-foreground">{t('aboutLanguage')}</dt>
                <dd>{broadcast.template_language}</dd>
                <dt className="text-muted-foreground">{t('aboutRecipients')}</dt>
                <dd className="tabular-nums">{broadcast.total_recipients.toLocaleString()}</dd>
                <dt className="text-muted-foreground">{t('aboutCreated')}</dt>
                <dd>{new Date(broadcast.created_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</dd>
                {broadcast.scheduled_at && (
                  <>
                    <dt className="text-muted-foreground">{t('aboutScheduled')}</dt>
                    <dd>{new Date(broadcast.scheduled_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</dd>
                  </>
                )}
              </dl>
            </CardContent>
          </Card>
          <Card className="gap-0 py-0">
            <PanelHeader icon={ChatCircleTextIcon} title={t('messageTitle')} />
            <CardContent className="p-4">
              <TemplatePhonePreview template={template} variables={{}} />
            </CardContent>
          </Card>
        </div>
      </div>

      <Dialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{t('deleteTitle')}</DialogTitle>
            <DialogDescription>{t('deletePrompt')}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmDelete(false)} disabled={deleting}>
              {t('cancel')}
            </Button>
            <Button variant="destructive" onClick={handleDelete} disabled={deleting}>
              {deleting ? t('deleting') : t('confirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** Mise hero: big number, block progress bar, a row of facts. */
function DeliveryHero({ broadcast: b, pending }: { broadcast: Broadcast; pending: number }) {
  const t = useTranslations('Broadcasts.detail');
  const total = Math.max(b.total_recipients, 1);
  const BLOCKS = 40;
  const done = Math.round((b.delivered_count / total) * BLOCKS);
  const failed = Math.round((b.failed_count / total) * BLOCKS);
  return (
    <Card className="gap-0 p-5">
      <div className="flex flex-col gap-5 sm:flex-row">
        <span className="flex size-28 shrink-0 items-center justify-center rounded-xl bg-muted ring-1 ring-border">
          <PaperPlaneTiltIcon className="size-10 text-muted-foreground" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm text-muted-foreground">{t('heroLabel')}</p>
          <p className="mt-1 flex items-baseline gap-2">
            <span className="text-5xl leading-none font-normal tracking-tight tabular-nums">{b.delivered_count.toLocaleString()}</span>
            <span className="text-xl text-muted-foreground">{t('heroOf', { total: b.total_recipients.toLocaleString() })}</span>
          </p>
          <div className="mt-4 flex gap-[3px]" role="img" aria-label={t('heroLabel')}>
            {Array.from({ length: BLOCKS }).map((_, i) => (
              <span
                key={i}
                className={cn(
                  'h-3 flex-1 rounded-[3px]',
                  i < done ? 'bg-foreground' : i < done + failed ? 'bg-status-critical' : 'bg-muted ring-1 ring-border ring-inset',
                )}
              />
            ))}
          </div>
          <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-4">
            <div><dt className="text-muted-foreground">{t('factRemaining')}</dt><dd className="font-medium tabular-nums">{pending.toLocaleString()}</dd></div>
            <div><dt className="text-muted-foreground">{t('factSent')}</dt><dd className="font-medium">{new Date(b.scheduled_at ?? b.created_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</dd></div>
            <div><dt className="text-muted-foreground">{t('aboutTemplate')}</dt><dd className="truncate font-medium">{b.template_name}</dd></div>
            <div><dt className="text-muted-foreground">{t('aboutLanguage')}</dt><dd className="font-medium">{b.template_language}</dd></div>
          </dl>
        </div>
      </div>
    </Card>
  );
}

/** Mise "Instructions": each delivery stage as a step tile with Done / In progress / Next. */
function StepCards({ broadcast: b }: { broadcast: Broadcast }) {
  const t = useTranslations('Broadcasts.detail');
  const tStatus = useTranslations('Broadcasts.status');
  const steps = [
    { label: tStatus('sent'), value: b.sent_count, base: b.total_recipients, baseLabel: t('ofRecipients') },
    { label: tStatus('delivered'), value: b.delivered_count, base: b.sent_count, baseLabel: t('ofSent') },
    { label: tStatus('read'), value: b.read_count, base: b.delivered_count, baseLabel: t('ofDelivered') },
    { label: tStatus('replied'), value: b.replied_count, base: b.read_count, baseLabel: t('ofRead') },
  ];
  const current = steps.findIndex((s) => s.base === 0 || s.value < s.base);
  return (
    <Card className="gap-0 py-0">
      <PanelHeader icon={ListChecksIcon} title={t('stepsTitle')} />
      <div className="grid gap-3 p-4 sm:grid-cols-2 xl:grid-cols-4">
        {steps.map((s, i) => {
          const state = current === -1 || i < current ? 'done' : i === current ? 'active' : 'next';
          return (
            <div
              key={s.label}
              className={cn(
                'rounded-xl p-3.5',
                state === 'active' ? 'bg-card ring-2 ring-foreground' : 'bg-muted/60 ring-1 ring-border',
              )}
            >
              <div className="flex items-center gap-2">
                <span
                  className={cn(
                    'flex size-6 items-center justify-center rounded-md text-xs font-medium',
                    state === 'done' ? 'bg-status-good text-white' : 'bg-card ring-1 ring-border',
                  )}
                >
                  {state === 'done' ? <CheckIcon className="size-3.5" /> : i + 1}
                </span>
                <span className="text-[15px] font-medium">{s.label}</span>
                <span
                  className={cn(
                    'ml-auto rounded-md px-1.5 py-0.5 text-xs',
                    state === 'done' ? 'bg-status-good/12 text-status-good' : state === 'active' ? 'bg-status-warning/12 text-status-warning' : 'text-muted-foreground ring-1 ring-border',
                  )}
                >
                  {t(`step_${state}`)}
                </span>
              </div>
              <p className="mt-3 text-2xl tabular-nums">{s.value.toLocaleString()}</p>
              <p className="text-sm text-muted-foreground">{t('stepShare', { percent: percentOf(s.value, s.base), base: s.baseLabel })}</p>
            </div>
          );
        })}
      </div>
    </Card>
  );
}

/** Mise "Yield": delivered vs read as two tiles, red note when sends fail. */
function RateCard({ broadcast: b }: { broadcast: Broadcast }) {
  const t = useTranslations('Broadcasts.detail');
  const delivered = percentOf(b.delivered_count, b.total_recipients);
  const read = percentOf(b.read_count, b.delivered_count);
  return (
    <Card className="gap-0 py-0">
      <PanelHeader icon={ChartBarIcon} title={t('rateTitle')} />
      <CardContent className="space-y-3 p-4">
        <div className="grid grid-cols-2 gap-3">
          {[
            { k: t('rateDelivered'), v: delivered, bad: false },
            { k: t('rateRead'), v: read, bad: b.delivered_count > 0 && read < 50 },
          ].map((x) => (
            <div key={x.k} className="rounded-xl bg-muted/60 p-3 ring-1 ring-border">
              <p className="text-xs text-muted-foreground">{x.k}</p>
              <p className={cn('mt-1 text-3xl tabular-nums', x.bad && 'text-status-critical')}>{x.v}%</p>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-card">
                <div className={cn('h-full rounded-full', x.bad ? 'bg-status-critical' : 'bg-foreground')} style={{ width: `${x.v}%` }} />
              </div>
            </div>
          ))}
        </div>
        {b.failed_count > 0 && (
          <div className="rounded-xl border border-status-critical/30 bg-status-critical/8 p-3 text-sm">
            <p className="flex items-center gap-1.5 font-medium text-status-critical">
              <WarningIcon className="size-4" />
              {t('failedAlert', { count: b.failed_count })}
            </p>
            <p className="mt-1 text-muted-foreground">{t('failedAlertHint')}</p>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
