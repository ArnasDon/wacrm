'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { format, formatDistanceToNow } from 'date-fns';
import { toast } from 'sonner';
import {
  Building2,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Search,
  ShieldAlert,
} from 'lucide-react';

import { useAuth } from '@/hooks/use-auth';
import { getDateLocale } from '@/i18n/date-locale';
import { formatMoney } from '@/lib/billing/money';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  SUSPEND_REASON_MAX,
  type PlatformAccountRow,
  type PlatformAccountsResponse,
} from '@/lib/platform/types';

/**
 * The admin console's client list: every client account on this
 * deployment, for the platform administrator (migration 063). The API
 * refuses anyone else, and middleware sends non-admins away from /admin.
 */
export function ClientsList() {
  const t = useTranslations('Platform');
  const dateLocale = getDateLocale(useLocale());
  const { isPlatformAdmin, accountId, profileLoading } = useAuth();

  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<PlatformAccountsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [forbidden, setForbidden] = useState(false);
  const [target, setTarget] = useState<PlatformAccountRow | null>(null);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ page: String(page) });
      if (query) params.set('search', query);
      const res = await fetch(`/api/platform/accounts?${params}`);
      if (res.status === 401 || res.status === 403) {
        setForbidden(true);
        return;
      }
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(body.error || t('loadFailed'));
        return;
      }
      setData(body as PlatformAccountsResponse);
    } catch {
      toast.error(t('loadFailed'));
    } finally {
      setLoading(false);
    }
  }, [page, query, t]);

  useEffect(() => {
    void load();
  }, [load]);

  // Debounce the search box into the query.
  useEffect(() => {
    const id = setTimeout(() => {
      setPage(1);
      setQuery(search.trim());
    }, 300);
    return () => clearTimeout(id);
  }, [search]);

  async function setSuspended(row: PlatformAccountRow, suspended: boolean, why?: string) {
    setSaving(true);
    try {
      const res = await fetch(`/api/platform/accounts/${row.account_id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ suspended, reason: why || undefined }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(body.error || t('updateFailed'));
        return;
      }
      toast.success(suspended ? t('suspendedToast', { name: row.name }) : t('reinstatedToast', { name: row.name }));
      setTarget(null);
      setReason('');
      await load();
    } catch {
      toast.error(t('updateFailed'));
    } finally {
      setSaving(false);
    }
  }

  if (!profileLoading && (forbidden || !isPlatformAdmin)) {
    return (
      <div className="flex h-64 flex-col items-center justify-center rounded-xl border border-dashed border-border bg-muted/40 text-center">
        <ShieldAlert className="h-8 w-8 text-muted-foreground" />
        <p className="mt-3 text-sm font-medium text-foreground">{t('forbiddenTitle')}</p>
        <p className="mt-1 max-w-sm text-sm text-muted-foreground">{t('forbiddenBody')}</p>
      </div>
    );
  }

  const total = data?.total ?? 0;
  const pageSize = data?.pageSize ?? 25;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const rows = data?.accounts ?? [];

  const fmtDate = (iso: string | null) =>
    iso ? format(new Date(iso), 'PP', { locale: dateLocale }) : '—';
  const fmtAgo = (iso: string | null) =>
    iso ? formatDistanceToNow(new Date(iso), { addSuffix: true, locale: dateLocale }) : t('never');

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-foreground">{t('clientsTitle')}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{t('description')}</p>
        </div>
        <div className="relative w-full max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('searchPlaceholder')}
            className="border-border bg-muted pl-9 text-foreground"
          />
        </div>
      </div>

      <p className="text-sm text-muted-foreground">{t('totalClients', { count: total })}</p>

      <div className="overflow-x-auto rounded-xl border border-border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('colBusiness')}</TableHead>
              <TableHead>{t('colOwner')}</TableHead>
              <TableHead>{t('colSignedUp')}</TableHead>
              <TableHead>{t('colWhatsApp')}</TableHead>
              <TableHead>{t('colPlan')}</TableHead>
              <TableHead className="text-right">{t('colWallet')}</TableHead>
              <TableHead className="text-right">{t('colContacts')}</TableHead>
              <TableHead>{t('colLastActivity')}</TableHead>
              <TableHead>{t('colStatus')}</TableHead>
              <TableHead className="text-right">{t('colActions')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading && rows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={9} className="h-32 text-center">
                  <Loader2 className="mx-auto h-5 w-5 animate-spin text-muted-foreground" />
                </TableCell>
              </TableRow>
            ) : rows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={9} className="h-32 text-center text-sm text-muted-foreground">
                  {query ? t('noMatches') : t('empty')}
                </TableCell>
              </TableRow>
            ) : (
              rows.map((row) => {
                const isOwn = row.account_id === accountId;
                const connected = row.whatsapp_status === 'connected';
                return (
                  <TableRow key={row.account_id}>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        {row.logo_url ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={row.logo_url}
                            alt=""
                            className="h-8 w-8 shrink-0 rounded-md border border-border bg-background object-contain"
                          />
                        ) : (
                          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-muted">
                            <Building2 className="h-4 w-4 text-muted-foreground" />
                          </div>
                        )}
                        <div className="min-w-0">
                          <Link
                            href={`/admin/clients/${row.account_id}`}
                            className="truncate font-medium text-foreground hover:text-primary hover:underline"
                          >
                            {row.name}
                          </Link>
                          {isOwn && (
                            <p className="text-xs text-muted-foreground">{t('yourAccount')}</p>
                          )}
                        </div>
                      </div>
                    </TableCell>
                    <TableCell>
                      <p className="text-foreground">{row.owner_name || '—'}</p>
                      <p className="text-xs text-muted-foreground">{row.owner_email || '—'}</p>
                    </TableCell>
                    <TableCell className="whitespace-nowrap">{fmtDate(row.created_at)}</TableCell>
                    <TableCell>
                      {row.whatsapp_status ? (
                        <div>
                          <Badge variant={connected ? 'default' : 'secondary'}>
                            {connected ? t('waConnected') : t('waNotConnected')}
                          </Badge>
                          {row.whatsapp_connection_method && (
                            <p className="mt-1 text-xs text-muted-foreground">
                              {row.whatsapp_connection_method === 'embedded'
                                ? t('waEmbedded')
                                : t('waManual')}
                            </p>
                          )}
                        </div>
                      ) : (
                        <Badge variant="outline">{t('waNone')}</Badge>
                      )}
                    </TableCell>
                    <TableCell>
                      {row.plan_status === 'none' ? (
                        <span className="text-sm text-muted-foreground">{t('noPlan')}</span>
                      ) : (
                        <div>
                          <p className="text-sm text-foreground">{row.plan_name ?? '—'}</p>
                          <p className="text-xs text-muted-foreground">
                            {row.plan_status === 'expired'
                              ? t('planExpired')
                              : t('renewsOn', { date: fmtDate(row.current_period_end) })}
                          </p>
                        </div>
                      )}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-right tabular-nums">
                      {formatMoney(row.wallet_balance, row.currency)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{row.contact_count}</TableCell>
                    <TableCell className="whitespace-nowrap text-sm text-muted-foreground">
                      {fmtAgo(row.last_message_at)}
                    </TableCell>
                    <TableCell>
                      {row.suspended_at ? (
                        <div title={row.suspended_reason ?? undefined}>
                          <Badge variant="destructive">{t('statusSuspended')}</Badge>
                          <p className="mt-1 text-xs text-muted-foreground">
                            {fmtDate(row.suspended_at)}
                          </p>
                        </div>
                      ) : (
                        <Badge variant="outline">{t('statusActive')}</Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-right">
                      {row.suspended_at ? (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={saving}
                          onClick={() => void setSuspended(row, false)}
                        >
                          {t('reinstate')}
                        </Button>
                      ) : (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={saving || isOwn}
                          title={isOwn ? t('cannotSuspendOwn') : undefined}
                          onClick={() => {
                            setReason('');
                            setTarget(row);
                          }}
                          className="text-destructive hover:text-destructive"
                        >
                          {t('suspend')}
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </div>

      {pages > 1 && (
        <div className="flex items-center justify-end gap-2 text-sm text-muted-foreground">
          <Button
            size="sm"
            variant="outline"
            disabled={page <= 1 || loading}
            onClick={() => setPage((p) => p - 1)}
            aria-label={t('prevPage')}
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>
          {t('pageOf', { page, pages })}
          <Button
            size="sm"
            variant="outline"
            disabled={page >= pages || loading}
            onClick={() => setPage((p) => p + 1)}
            aria-label={t('nextPage')}
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      )}

      <Dialog open={!!target} onOpenChange={(open) => !open && !saving && setTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('suspendTitle', { name: target?.name ?? '' })}</DialogTitle>
            <DialogDescription>{t('suspendBody')}</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="suspend-reason" className="text-muted-foreground">
              {t('reasonLabel')}
            </Label>
            <Textarea
              id="suspend-reason"
              value={reason}
              maxLength={SUSPEND_REASON_MAX}
              onChange={(e) => setReason(e.target.value)}
              placeholder={t('reasonPlaceholder')}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" disabled={saving} onClick={() => setTarget(null)}>
              {t('cancel')}
            </Button>
            <Button
              variant="destructive"
              disabled={saving}
              onClick={() => target && void setSuspended(target, true, reason.trim())}
            >
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              {t('confirmSuspend')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
