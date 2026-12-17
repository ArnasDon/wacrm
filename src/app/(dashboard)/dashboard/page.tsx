"use client"

import { useRememberedState } from '@/hooks/use-remembered-state';
import { RequireWorkspacePermission } from '@/components/auth/require-workspace-permission';
import { useCallback, useEffect, useRef, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { useAuth } from '@/hooks/use-auth'
import { formatCurrency, formatTotals, totalsByCurrency } from '@/lib/currency'
import {
  MessageSquare,
  UserPlus,
  DollarSign,
  Send,
} from 'lucide-react'

import {
  loadActivity,
  loadConversationsSeries,
  loadMetrics,
  loadPipelineDonut,
  loadResponseTime,
} from '@/lib/dashboard/queries'
import type {
  ActivityItem,
  ConversationsSeriesPoint,
  MetricsBundle,
  PipelineDonutData,
  ResponseTimeSummary,
} from '@/lib/dashboard/types'

import { EmptyState } from '@/components/dashboard/empty-state'
import { LoadError } from '@/components/dashboard/load-error'
import { MetricCard } from '@/components/dashboard/metric-card'
import { SkeletonCard } from '@/components/dashboard/skeleton'
import { QuickActions } from '@/components/dashboard/quick-actions'
import { ConversationsChart } from '@/components/dashboard/conversations-chart'
import { PipelineDonut } from '@/components/dashboard/pipeline-donut'
import { ResponseTimeChart, formatMinutes } from '@/components/dashboard/response-time-chart'
import { ActivityFeed } from '@/components/dashboard/activity-feed'

import { useTranslations } from 'next-intl'

type RangeDays = 7 | 30 | 90
type Widget = 'metrics' | 'series' | 'pipeline' | 'responseTime' | 'activity'

export default function DashboardPage() {
  return (
    <RequireWorkspacePermission permission="reports.read">
      <DashboardContent />
    </RequireWorkspacePermission>
  );
}

function DashboardContent() {
  const t = useTranslations('Dashboard.page')
  const mobile = useTranslations('Mobile')
  const { defaultCurrency } = useAuth()
  const [metrics, setMetrics] = useRememberedState<MetricsBundle | null>('dashboard.metrics', null)
  const [metricsLoading, setMetricsLoading] = useState(metrics === null)

  const [range, setRange] = useRememberedState<RangeDays>('dashboard.range', 30)
  const firstRange = useRef(range)
  // Kept per range so switching tabs shows what we already have while it
  // refreshes. Ranges the user hasn't opened yet stay null.
  const [series, setSeries] = useRememberedState<Record<RangeDays, ConversationsSeriesPoint[] | null>>('dashboard.series', {
    7: null,
    30: null,
    90: null,
  })
  const [seriesLoading, setSeriesLoading] = useState(series[range] === null)

  const [pipeline, setPipeline] = useRememberedState<PipelineDonutData | null>('dashboard.pipeline', null)
  const [pipelineLoading, setPipelineLoading] = useState(pipeline === null)

  const [responseTime, setResponseTime] = useRememberedState<ResponseTimeSummary | null>('dashboard.responseTime', null)
  const [responseTimeLoading, setResponseTimeLoading] = useState(responseTime === null)

  const [activity, setActivity] = useRememberedState<ActivityItem[] | null>('dashboard.activity', null)
  const [activityLoading, setActivityLoading] = useState(activity === null)

  // Which blocks could not be read last time. What was already on screen stays.
  const [failed, setFailed] = useState<Partial<Record<Widget, boolean>>>({})
  const settle = useCallback(<T,>(widget: Widget, load: Promise<T>, show: (value: T) => void) =>
    load.then(
      (value) => {
        show(value)
        setFailed((prev) => ({ ...prev, [widget]: false }))
      },
      (error) => {
        console.error(`[dashboard] ${widget} failed:`, error)
        setFailed((prev) => ({ ...prev, [widget]: true }))
      },
    ), [])

  const loadAll = useCallback((shown: RangeDays) => {
    const db = createClient()

    // Kick everything off in parallel. Each block has its own
    // setState + finally so a slow query doesn't hold up faster
    // sections — each widget shows its own skeleton independently.
    void settle('metrics', loadMetrics(db), setMetrics).finally(() => setMetricsLoading(false))

    void settle('series', loadConversationsSeries(db, shown), (s) => setSeries((prev) => ({ ...prev, [shown]: s })))
      .finally(() => setSeriesLoading(false))

    void settle('pipeline', loadPipelineDonut(db), setPipeline).finally(() => setPipelineLoading(false))

    void settle('responseTime', loadResponseTime(db), setResponseTime).finally(() => setResponseTimeLoading(false))

    // Fetch up to 50 so the biggest page-size option in the feed
    // (50 rows) is already in memory — switching sizes then becomes
    // a pure client-side slice with no extra round trip.
    void settle('activity', loadActivity(db, 50), setActivity).finally(() => setActivityLoading(false))
  }, [setMetrics, setSeries, setPipeline, setResponseTime, setActivity, settle])

  useEffect(() => {
    loadAll(firstRange.current)
  }, [loadAll])

  function retry() {
    setMetricsLoading(metrics === null)
    setSeriesLoading(series[range] === null)
    setPipelineLoading(pipeline === null)
    setResponseTimeLoading(responseTime === null)
    setActivityLoading(activity === null)
    loadAll(range)
  }

  // Range switch handler — kept in an event callback (not an effect)
  // so the setState calls stay out of the react-hooks/set-state-in-effect
  // rule's way. A previously viewed range shows at once and refreshes.
  const handleRangeChange = useCallback(
    (r: RangeDays) => {
      setRange(r)
      setSeriesLoading(series[r] === null)
      const db = createClient()
      void settle('series', loadConversationsSeries(db, r), (s) => setSeries((prev) => ({ ...prev, [r]: s })))
        .finally(() => setSeriesLoading(false))
    },
    [series, setRange, setSeries, settle],
  )

  // One figure per currency: the account's in large, the others below.
  const openDeals = totalsByCurrency(metrics?.openDeals ?? [], defaultCurrency)

  return (
    <div className="space-y-5">
      {/* Header — the mobile shell already shows the page title. */}
      <div className="max-lg:hidden">
        <h1 className="text-2xl font-bold text-foreground">{t('title')}</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {t('description')}
        </p>
      </div>

      {Object.values(failed).some(Boolean) && (
        <LoadError message={t('loadFailed')} retry={t('retry')} onRetry={retry} />
      )}

      {/* Metric cards */}
      <div className="grid grid-cols-2 gap-2 sm:gap-4 lg:grid-cols-4">
        {failed.metrics && !metrics && !metricsLoading ? (
          <EmptyState failed className="col-span-full min-h-28" />
        ) : metricsLoading || !metrics ? (
          Array.from({ length: 4 }).map((_, i) => <SkeletonCard key={i} />)
        ) : (
          <>
            <MetricCard
              title={t('activeConversations')}
              value={metrics.activeConversations.current.toLocaleString()}
              icon={MessageSquare}
              delta={{
                sign: metrics.activeConversations.previous,
                label: deltaLabel(
                  metrics.activeConversations.previous, 
                  t('newTodayVsYesterday'), 
                  t('noChange', { suffix: t('newTodayVsYesterday') })
                ),
              }}
            />
            <MetricCard
              title={t('newContactsToday')}
              value={metrics.newContactsToday.current.toLocaleString()}
              icon={UserPlus}
              delta={{
                sign:
                  metrics.newContactsToday.current - metrics.newContactsToday.previous,
                label: deltaLabel(
                  metrics.newContactsToday.current - metrics.newContactsToday.previous,
                  t('vsYesterday'),
                  t('noChange', { suffix: t('vsYesterday') })
                ),
              }}
            />
            <MetricCard
              title={t('openDealsValue')}
              value={formatCurrency(openDeals[0]?.value ?? 0, openDeals[0]?.currency ?? defaultCurrency)}
              icon={DollarSign}
              subtitle={[
                t('openDeals', { count: metrics.openDealsCount }),
                openDeals.length > 1 && t('otherCurrencies', { amounts: formatTotals(openDeals.slice(1), defaultCurrency) }),
              ].filter(Boolean).join(' · ')}
            />
            <MetricCard
              title={t('messagesSentToday')}
              value={metrics.messagesSentToday.current.toLocaleString()}
              icon={Send}
              delta={{
                sign:
                  metrics.messagesSentToday.current - metrics.messagesSentToday.previous,
                label: deltaLabel(
                  metrics.messagesSentToday.current - metrics.messagesSentToday.previous,
                  t('vsYesterday'),
                  t('noChange', { suffix: t('vsYesterday') })
                ),
              }}
            />
          </>
        )}
      </div>

      {/* First response, at a glance. The weekday chart is further down. */}
      {responseTime && (
        <section className="bg-muted rounded-[10px] p-3.5 sm:hidden">
          <h2 className="text-[15px] font-semibold">{mobile('firstResponse')}</h2>
          <p className="mt-1.5 text-2xl font-bold tabular-nums">{formatMinutes(responseTime.thisWeekAvg)}</p>
          <p className="text-muted-foreground mt-1 text-xs">{mobile('responseTarget', { minutes: 5 })}</p>
        </section>
      )}

      {/* Quick actions */}
      <QuickActions />

      {/* Charts row */}
      {/* items-stretch (the grid default) stretches the two columns to
          match the tallest sibling; adding h-full on each wrapper and
          on the inner panels makes both cards actually fill that
          stretched height so their rounded borders line up. Without
          this, the pipeline card rendered at its natural (shorter)
          height while the line chart drove the row height. */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
        <div className="h-full lg:col-span-3">
          <ConversationsChart
            series={series}
            loading={seriesLoading}
            failed={failed.series}
            range={range}
            onRangeChange={handleRangeChange}
          />
        </div>
        <div className="h-full lg:col-span-2">
          <PipelineDonut
            data={pipeline}
            loading={pipelineLoading}
            failed={failed.pipeline}
            currency={defaultCurrency}
          />
        </div>
      </div>

      {/* Response time */}
      <ResponseTimeChart data={responseTime} loading={responseTimeLoading} failed={failed.responseTime} />

      {/* Activity feed */}
      <ActivityFeed items={activity} loading={activityLoading} failed={failed.activity} />
    </div>
  )
}

// ------------------------------------------------------------

function deltaLabel(delta: number, suffix: string, noChangeLabel: string): string {
  if (delta === 0) return noChangeLabel
  const sign = delta > 0 ? '+' : ''
  return `${sign}${delta.toLocaleString()} ${suffix}`
}
