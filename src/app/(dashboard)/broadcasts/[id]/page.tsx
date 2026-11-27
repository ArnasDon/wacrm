'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { fetchAllPages } from '@/lib/supabase/paged-query';
import { Broadcast, BroadcastRecipient, RecipientStatus, MessageTemplate } from '@/types';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { SelectCells, SelectHead, useRowSelection } from '@/components/page/table-bits';
import { BlockBar, Callout, Chip, HeadLabel, KeyValues, PageHeader, Panel, SearchPill, Segmented, SHEET, StatRow, StepTiles, type Tone } from '@/components/ef';
import { humanizeTemplateName, templateLanguageLabel } from '@/lib/templates/display';
import { TemplatePhonePreview } from '@/components/broadcasts/template-phone-preview';
import { fallbackTint } from '@/lib/avatar-tint';
import { DotsThreeIcon, WarningIcon, InfoIcon, ChatCircleTextIcon, PaperPlaneTiltIcon, UsersIcon, UserIcon, EyeIcon, CircleHalfIcon, GlobeIcon, CalendarBlankIcon, ClockIcon } from '@phosphor-icons/react';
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
import { ArrowLeftIcon as ArrowLeft, CircleNotchIcon as Loader2, DownloadIcon as Download, TrashIcon as Trash2, PlayCircleIcon as PlayCircle } from "@phosphor-icons/react";
import { toast } from 'sonner';
import {
  getBroadcastStatus,
  getRecipientStatus,
} from '@/lib/broadcast-status';
import { isBroadcastDeliveryInFlight } from '@/lib/whatsapp/broadcast-delivery-lease';
import { useLocale, useTranslations } from 'next-intl';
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
  const locale = useLocale();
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

  const steps = [
    { title: tStatus('sent'), value: broadcast.sent_count, base: broadcast.total_recipients, baseLabel: t('ofRecipients') },
    { title: tStatus('delivered'), value: broadcast.delivered_count, base: broadcast.sent_count, baseLabel: t('ofSent') },
    { title: tStatus('read'), value: broadcast.read_count, base: broadcast.delivered_count, baseLabel: t('ofDelivered') },
    { title: tStatus('replied'), value: broadcast.replied_count, base: broadcast.read_count, baseLabel: t('ofRead') },
  ];
  const current = steps.findIndex((st) => st.base === 0 || st.value < st.base);
  const live = broadcast.status === 'sending' || broadcast.status === 'scheduled';
  const sentAt = new Date(broadcast.scheduled_at ?? broadcast.created_at);

  return (
    <div className="mx-auto max-w-[1400px] space-y-8">
      <PageHeader
        back={
          <Button variant="outline" size="icon" onClick={() => router.push('/broadcasts')} aria-label={t('backToBroadcasts')}>
            <ArrowLeft />
          </Button>
        }
        title={broadcast.name}
        chips={<Chip tone={REPORT_TONE[broadcast.status] ?? 'neutral'} dot>{tStatus(status.label)}</Chip>}
        context={`${humanizeTemplateName(broadcast.template_name)} · ${sentAt.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}`}
        actions={
          <>
            <Button variant="outline" onClick={handleExport} disabled={recipients.length === 0}>
              <Download />
              {t('exportCsv')}
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant="outline" size="icon" aria-label={t('moreActions')} />}>
                <DotsThreeIcon />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem variant="destructive" disabled={broadcast.status === 'sending'} onClick={() => setConfirmDelete(true)}>
                  <Trash2 />
                  {t('delete')}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        }
      />

      <StatRow
        items={[
          { label: tStatus('sent'), value: broadcast.sent_count.toLocaleString(), pill: t('heroOf', { total: broadcast.total_recipients.toLocaleString() }) },
          { label: tStatus('delivered'), value: `${percentOf(broadcast.delivered_count, broadcast.total_recipients)}%`, pill: broadcast.delivered_count.toLocaleString() },
          { label: tStatus('read'), value: `${percentOf(broadcast.read_count, broadcast.delivered_count)}%`, pill: broadcast.read_count.toLocaleString() },
          { label: tStatus('replied'), value: `${percentOf(broadcast.replied_count, broadcast.read_count)}%`, pill: broadcast.replied_count.toLocaleString(), pillTone: broadcast.replied_count > 0 ? 'good' : 'neutral' },
        ]}
      />

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
        {/* Main */}
        <div className="min-w-0 space-y-6">
          <Panel icon={PaperPlaneTiltIcon} title={t('deliveryTitle')}>
            <p className="text-sm text-muted-foreground">{t('heroLabel')}</p>
            <p className="mt-1 flex items-baseline gap-2">
              <span className="text-5xl leading-none font-light tracking-tight tabular-nums">{broadcast.delivered_count.toLocaleString()}</span>
              <span className="text-xl text-muted-foreground">{t('heroOf', { total: broadcast.total_recipients.toLocaleString() })}</span>
            </p>
            <div className="mt-4">
              <BlockBar value={broadcast.delivered_count} of={broadcast.total_recipients} bad={broadcast.failed_count} label={t('heroLabel')} />
            </div>
            <div className="mt-6">
              <StepTiles
                steps={steps.map((st, i) => {
                  const state = current === -1 || i < current ? 'done' : i === current ? 'active' : 'next';
                  return {
                    title: st.title,
                    state,
                    // A finished campaign never shows "In progress": the stuck step says Stopped.
                    stateLabel: state === 'active' && !live ? t('step_stopped') : t(`step_${state}`),
                    value: st.value.toLocaleString(),
                    note: t('stepShare', { percent: percentOf(st.value, st.base), base: st.baseLabel }),
                  };
                })}
              />
            </div>
          </Panel>

          <Panel
            icon={UsersIcon}
            title={t('recipientsTitle')}
            count={recipients.length}
            action={<SearchPill value={search} onChange={setSearch} placeholder={t('searchRecipients')} className="w-56" />}
            flush
          >
            <div className="border-b border-line px-5 py-3">
              <Segmented
                value={statusFilter}
                onChange={setStatusFilter}
                label={t('recipientsTitle')}
                items={[
                  { value: 'all' as const, label: t('allStatuses'), count: recipients.length },
                  ...RECIPIENT_STATUSES.filter((st) => counts[st]).map((st) => ({
                    value: st,
                    label: tStatus(getRecipientStatus(st).label),
                    count: counts[st],
                  })),
                ]}
              />
            </div>
            {shown.length === 0 ? (
              <p className="px-5 py-12 text-center text-sm text-muted-foreground">
                {recipients.length === 0 ? t('noRecipients') : t('noRecipientsFilter')}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <Table className={SHEET.table}>
                  <TableHeader>
                    <TableRow className={SHEET.headRow}>
                      <SelectHead sel={sel} />
                      <TableHead><HeadLabel icon={UserIcon}>{t('table.contact')}</HeadLabel></TableHead>
                      <TableHead><HeadLabel icon={CircleHalfIcon}>{t('table.status')}</HeadLabel></TableHead>
                      <TableHead className="hidden md:table-cell"><HeadLabel icon={PaperPlaneTiltIcon}>{t('table.sent')}</HeadLabel></TableHead>
                      <TableHead className="hidden lg:table-cell"><HeadLabel icon={EyeIcon}>{t('table.read')}</HeadLabel></TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {shown.map((r, i) => {
                      const rs = getRecipientStatus(r.status);
                      const name = r.contact?.name ?? t('unknownContact');
                      return (
                        <TableRow key={r.id} className={SHEET.row} data-state={sel.selected.has(r.id) ? 'selected' : undefined}>
                          <SelectCells sel={sel} id={r.id} index={i} label={name} />
                          <TableCell>
                            <div className="flex items-center gap-3">
                              <span className={cn('flex size-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold', fallbackTint(name))}>
                                {name.charAt(0).toUpperCase()}
                              </span>
                              <div className="min-w-0">
                                <p className="truncate font-medium">{name}</p>
                                <p className="truncate text-sm text-muted-foreground tabular-nums">{r.contact?.phone ?? '-'}</p>
                              </div>
                            </div>
                          </TableCell>
                          <TableCell>
                            <Chip tone={RECIPIENT_TONE[r.status] ?? 'neutral'} dot>{tStatus(rs.label)}</Chip>
                            {r.error_message && <p className="mt-1 max-w-xs truncate text-xs text-status-critical">{r.error_message}</p>}
                          </TableCell>
                          <TableCell className="hidden text-muted-foreground md:table-cell">
                            {r.sent_at ? new Date(r.sent_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '—'}
                          </TableCell>
                          <TableCell className="hidden text-muted-foreground lg:table-cell">
                            {r.read_at ? new Date(r.read_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '—'}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            )}
          </Panel>
        </div>

        {/* Side: problems first, then the message, then facts */}
        <div className="space-y-6">
          {!deliveryInFlight && retryableCount > 0 && (
            <Callout
              tone="bad"
              icon={WarningIcon}
              title={t('failedAlert', { count: retryableCount })}
              action={{ label: t('retryFailed', { count: retryableCount }), onClick: () => handleResume('failed') }}
            >
              {t('failedAlertHint')}
            </Callout>
          )}
          {!deliveryInFlight && pendingCount > 0 && (
            <Callout
              tone="warn"
              icon={PlayCircle}
              title={isStalled ? t('resumeStalledTitle') : t('resumeTitle')}
              action={{ label: t('resumePending', { count: pendingCount }), onClick: () => handleResume('pending') }}
            >
              {t('resumeStalledHint', { count: pendingCount })}
            </Callout>
          )}
          {resumingScope && (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
              {t('working')}
            </p>
          )}
          <Panel icon={ChatCircleTextIcon} title={t('messageTitle')}>
            <TemplatePhonePreview template={template} variables={{}} />
          </Panel>
          <Panel icon={InfoIcon} title={t('aboutTitle')}>
            <KeyValues
              items={[
                { icon: ChatCircleTextIcon, label: t('aboutTemplate'), value: humanizeTemplateName(broadcast.template_name) },
                { icon: GlobeIcon, label: t('aboutLanguage'), value: templateLanguageLabel(broadcast.template_language, locale) },
                { icon: UsersIcon, label: t('aboutRecipients'), value: broadcast.total_recipients.toLocaleString() },
                { icon: CalendarBlankIcon, label: t('aboutCreated'), value: new Date(broadcast.created_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) },
                ...(broadcast.scheduled_at
                  ? [{ icon: ClockIcon, label: t('aboutScheduled'), value: new Date(broadcast.scheduled_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) }]
                  : []),
              ]}
            />
          </Panel>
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

const REPORT_TONE: Partial<Record<Broadcast['status'], Tone>> = { sent: 'good', sending: 'blue', scheduled: 'orange', failed: 'bad', draft: 'neutral' };
const RECIPIENT_TONE: Partial<Record<RecipientStatus, Tone>> = { pending: 'neutral', sent: 'blue', delivered: 'blue', read: 'good', replied: 'good', failed: 'bad' };
