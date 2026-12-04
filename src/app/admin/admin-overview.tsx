'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { format, parseISO } from 'date-fns';
import { toast } from 'sonner';
import { AlertTriangle, Loader2 } from 'lucide-react';

import { BarChart } from '@/components/tremor/bar-chart';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { getDateLocale } from '@/i18n/date-locale';
import { formatMoney } from '@/lib/billing/money';
import {
  BILLING_CURRENCIES,
  OVERVIEW_RANGES,
  type PlatformOverview,
} from '@/lib/platform/types';

function StatTile({
  label,
  value,
  detail,
  href,
}: {
  label: string;
  value: React.ReactNode;
  detail?: React.ReactNode;
  href?: string;
}) {
  const body = (
    <Card className="h-full gap-1 px-4 py-4 transition-colors hover:border-primary/40">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <p className="text-2xl font-semibold tabular-nums text-foreground">{value}</p>
      {detail && <p className="text-xs text-muted-foreground">{detail}</p>}
    </Card>
  );
  return href ? (
    <Link href={href} className="block h-full">
      {body}
    </Link>
  ) : (
    body
  );
}

/** /admin — headline numbers and growth charts for the whole platform. */
export function AdminOverview() {
  const t = useTranslations('Platform.overview');
  const fmt = useFormatter();
  const dateLocale = getDateLocale(useLocale());
  const [days, setDays] = useState<number>(30);
  const [data, setData] = useState<PlatformOverview | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/platform/overview?days=${days}`);
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(body.error || t('loadFailed'));
        return;
      }
      setData(body.overview as PlatformOverview);
    } catch {
      toast.error(t('loadFailed'));
    } finally {
      setLoading(false);
    }
  }, [days, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const n = (v: number) => fmt.number(Number(v) || 0);
  const a = data?.accounts;
  const signupLabel = t('seriesSignups');
  const inLabel = t('seriesIncoming');
  const outLabel = t('seriesOutgoing');
  const series = (data?.series ?? []).map((d) => ({
    label: format(parseISO(d.day), 'd MMM', { locale: dateLocale }),
    [signupLabel]: d.signups,
    [inLabel]: d.incoming,
    [outLabel]: d.outgoing,
  }));
  const signupsInRange = (data?.series ?? []).reduce((s, d) => s + d.signups, 0);
  const signupChange =
    a && a.new_prev_30d > 0
      ? Math.round(((a.new_30d - a.new_prev_30d) / a.new_prev_30d) * 100)
      : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-foreground">{t('title')}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{t('description')}</p>
        </div>
        <Tabs value={String(days)} onValueChange={(v) => setDays(Number(v))}>
          <TabsList>
            {OVERVIEW_RANGES.map((r) => (
              <TabsTrigger key={r} value={String(r)} className="px-3 text-xs">
                {t('rangeDays', { days: r })}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      </div>

      {!data ? (
        <div className="flex h-64 items-center justify-center">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        </div>
      ) : (
        <>
          {/* Clients */}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <StatTile
              label={t('totalClients')}
              value={n(a!.total)}
              detail={t('newThisWeek', { count: a!.new_7d })}
              href="/admin/clients"
            />
            <StatTile
              label={t('newSignups30')}
              value={n(a!.new_30d)}
              detail={
                signupChange === null
                  ? t('noPrevious')
                  : t('vsPrevious', { change: `${signupChange > 0 ? '+' : ''}${signupChange}%` })
              }
            />
            <StatTile
              label={t('whatsappConnected')}
              value={n(a!.whatsapp_connected)}
              detail={t('ofClients', { total: a!.total })}
            />
            <StatTile
              label={t('activePlans')}
              value={n(a!.plan_active)}
              detail={t('renewingSoon', { count: a!.renewing_7d })}
            />
            <StatTile
              label={t('suspended')}
              value={n(a!.suspended)}
              detail={t('expiredPlans', { count: a!.plan_expired })}
            />
          </div>

          {/* Money, per currency: INR and USD are never added together */}
          <div className="grid gap-3 md:grid-cols-2">
            {BILLING_CURRENCIES.map((cur) => {
              const m = data.money[cur];
              return (
                <Card key={cur} className="gap-3 px-4 py-4">
                  <p className="text-xs font-medium text-muted-foreground">
                    {t('moneyTitle', { currency: cur, days: data.days })}
                  </p>
                  <div className="grid grid-cols-3 gap-3">
                    <div>
                      <p className="text-xs text-muted-foreground">{t('revenue')}</p>
                      <p className="text-lg font-semibold tabular-nums text-foreground">
                        {formatMoney(m.revenue, cur)}
                      </p>
                    </div>
                    <div>
                      <p className="text-xs text-muted-foreground">{t('topups')}</p>
                      <p className="text-lg font-semibold tabular-nums text-foreground">
                        {formatMoney(m.topups, cur)}
                      </p>
                    </div>
                    <div>
                      <p className="text-xs text-muted-foreground">{t('walletsHeld')}</p>
                      <p className="text-lg font-semibold tabular-nums text-foreground">
                        {formatMoney(m.wallets, cur)}
                      </p>
                    </div>
                  </div>
                </Card>
              );
            })}
          </div>

          {a!.plan_expired > 0 && (
            <div className="flex items-center gap-2 rounded-lg border border-status-warning/30 bg-status-warning/10 px-3 py-2 text-sm text-foreground">
              <AlertTriangle className="h-4 w-4 shrink-0 text-status-warning" />
              {t('expiredBanner', { count: a!.plan_expired })}
            </div>
          )}

          <div className={loading ? 'opacity-60 transition-opacity' : 'transition-opacity'}>
            <div className="grid gap-4 xl:grid-cols-2">
              <Card>
                <CardHeader>
                  <CardTitle>{t('signupsChart')}</CardTitle>
                  <CardDescription>
                    {t('signupsChartDesc', { count: signupsInRange, days: data.days })}
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <BarChart
                    className="h-60"
                    data={series}
                    index="label"
                    categories={[signupLabel]}
                    colors={['teal']}
                    yAxisWidth={32}
                    allowDecimals={false}
                    showLegend={false}
                    valueFormatter={(v) => fmt.number(v)}
                  />
                </CardContent>
              </Card>
              <Card>
                <CardHeader>
                  <CardTitle>{t('messagesChart')}</CardTitle>
                  <CardDescription>
                    {t('messagesChartDesc', {
                      incoming: n(data.messages.incoming),
                      outgoing: n(data.messages.outgoing),
                    })}
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <BarChart
                    className="h-60"
                    data={series}
                    index="label"
                    categories={[inLabel, outLabel]}
                    colors={['teal', 'violet']}
                    type="stacked"
                    yAxisWidth={40}
                    allowDecimals={false}
                    legendPosition="right"
                    valueFormatter={(v) => fmt.number(v)}
                  />
                </CardContent>
              </Card>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
