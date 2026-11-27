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
import { DotsThreeIcon, MagnifyingGlassIcon, WarningIcon, InfoIcon, ChatCircleTextIcon } from '@phosphor-icons/react';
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
import { Progress } from '@/components/ui/progress';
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
          <DeliveryHero broadcast={broadcast} />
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
        </div>

        {/* Side: facts + the message itself */}
        <div className="space-y-5 xl:sticky xl:top-0">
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

/** Mise-style hero: one segmented bar for where every recipient is right now. */
function DeliveryHero({ broadcast: b }: { broadcast: Broadcast }) {
  const t = useTranslations('Broadcasts.detail');
  const tStatus = useTranslations('Broadcasts.status');
  const total = Math.max(b.total_recipients, 1);
  const read = b.read_count;
  const deliveredOnly = Math.max(0, b.delivered_count - b.read_count);
  const sentOnly = Math.max(0, b.sent_count - b.delivered_count - b.failed_count);
  const failed = b.failed_count;
  const pending = Math.max(0, b.total_recipients - b.sent_count);
  const parts = [
    { key: 'read', label: tStatus('read'), value: read, className: 'bg-emerald-500' },
    { key: 'delivered', label: tStatus('delivered'), value: deliveredOnly, className: 'bg-sky-500' },
    { key: 'sent', label: tStatus('sent'), value: sentOnly, className: 'bg-sky-200 dark:bg-sky-800' },
    { key: 'failed', label: tStatus('failed'), value: failed, className: 'bg-status-critical' },
    { key: 'pending', label: tStatus('pending'), value: pending, className: 'bg-muted' },
  ];
  return (
    <Card className="gap-4 p-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs text-muted-foreground">{t('heroLabel')}</p>
          <p className="font-heading text-4xl font-medium tracking-tight tabular-nums">
            {b.delivered_count.toLocaleString()}
            <span className="ml-2 text-xl text-muted-foreground">{t('heroOf', { total: b.total_recipients.toLocaleString() })}</span>
          </p>
        </div>
        <p className="text-sm text-muted-foreground">{t('heroRead', { percent: percentOf(b.read_count, b.delivered_count) })}</p>
      </div>
      <div className="flex h-3 w-full overflow-hidden rounded-full bg-muted" role="img" aria-label={t('heroLabel')}>
        {parts.map((p) =>
          p.value > 0 ? (
            <div key={p.key} className={p.className} style={{ width: `${(p.value / total) * 100}%` }} title={`${p.label}: ${p.value}`} />
          ) : null,
        )}
      </div>
      <div className="flex flex-wrap gap-x-6 gap-y-2 text-xs">
        {parts.map((p) => (
          <span key={p.key} className="inline-flex items-center gap-1.5 text-muted-foreground">
            <span className={`size-2 rounded-full ${p.className}`} />
            {p.label}
            <span className="font-medium text-foreground tabular-nums">{p.value.toLocaleString()}</span>
          </span>
        ))}
      </div>
    </Card>
  );
}

/** Step cards: each stage as a share of the stage before it, so drop-offs stand out. */
function StepCards({ broadcast: b }: { broadcast: Broadcast }) {
  const t = useTranslations('Broadcasts.detail');
  const tStatus = useTranslations('Broadcasts.status');
  const steps = [
    { n: 1, label: tStatus('sent'), value: b.sent_count, base: b.total_recipients, baseLabel: t('ofRecipients') },
    { n: 2, label: tStatus('delivered'), value: b.delivered_count, base: b.sent_count, baseLabel: t('ofSent') },
    { n: 3, label: tStatus('read'), value: b.read_count, base: b.delivered_count, baseLabel: t('ofDelivered') },
    { n: 4, label: tStatus('replied'), value: b.replied_count, base: b.read_count, baseLabel: t('ofRead') },
  ];
  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {steps.map((s) => {
        const pct = percentOf(s.value, s.base);
        const done = s.base > 0 && s.value >= s.base;
        return (
          <Card key={s.n} size="sm" className="gap-2 px-4">
            <div className="flex items-center gap-2">
              <span className="flex size-5 items-center justify-center rounded-sm bg-muted text-[11px] font-medium tabular-nums">{s.n}</span>
              <span className="text-sm font-medium">{s.label}</span>
              {done && <span className="ml-auto rounded-sm bg-status-good/12 px-1.5 py-0.5 text-[11px] font-medium text-status-good">{t('stepDone')}</span>}
            </div>
            <p className="font-heading text-2xl font-medium tabular-nums">{s.value.toLocaleString()}</p>
            <Progress value={pct} aria-label={s.label} />
            <p className="text-xs text-muted-foreground">{t('stepShare', { percent: pct, base: s.baseLabel })}</p>
          </Card>
        );
      })}
    </div>
  );
}
