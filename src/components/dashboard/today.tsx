'use client'

import Link from 'next/link'
import { useState } from 'react'
import {
  ArrowRightIcon,
  CaretRightIcon,
  ChatCircleIcon,
  CheckCircleIcon,
  ClockIcon,
  EnvelopeOpenIcon,
  FlowArrowIcon,
  LightningIcon,
  TimerIcon,
  UserPlusIcon,
  WarningIcon,
  LayoutIcon,
  ChartBarIcon,
} from '@phosphor-icons/react'
import { useTranslations } from 'next-intl'

import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { buttonVariants } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemTitle,
} from '@/components/ui/item'
import { Progress } from '@/components/ui/progress'
import { Skeleton } from '@/components/ui/skeleton'
import { buildAttentionItems, percentChange, type AttentionItem } from '@/lib/dashboard/attention-items'
import { minutesBetween, waitTone, type DashboardOverview } from '@/lib/dashboard/overview'
import { cn } from '@/lib/utils'
import { IconTile, PanelHeader, StatStrip, type PageIcon, type Stat } from '@/components/page/parts'
import { FailedMessagesDialog } from './failed-messages-dialog'
import { initialsOf } from './initials'
import { useFormatDuration } from './use-format-duration'

type Icon = PageIcon

const WAIT_TEXT = { critical: 'text-status-critical', warning: 'text-status-warning', normal: 'text-foreground' } as const
const DAY_MIN = 24 * 60

function Delta({ value, invert = false }: { value: number | null; invert?: boolean }) {
  const t = useTranslations('Dashboard.overview.today')
  if (value === null) return <span className="text-muted-foreground">{t('noCompare')}</span>
  const good = invert ? value <= 0 : value >= 0
  return (
    <span className={cn('font-medium tabular-nums', good ? 'text-status-good' : 'text-status-critical')}>
      {value >= 0 ? '+' : ''}
      {Math.round(value)}%
    </span>
  )
}

/* ---------------- Stat strip ---------------- */

export function TodayStats({ data, now }: { data: DashboardOverview | null; now: number }) {
  const t = useTranslations('Dashboard.overview.today')
  const tk = useTranslations('Dashboard.overview.kpi')
  const formatDuration = useFormatDuration()

  if (!data) return <Skeleton className="h-[132px] w-full rounded-lg" />

  const a = data.attention
  const k = data.kpis
  const median = data.replies.medianHuman
  const target = data.replyTargetMinutes
  const readRate = k.broadcastDelivered > 0 ? (k.broadcastRead / k.broadcastDelivered) * 100 : null
  const readPrev = k.broadcastDeliveredPrevious > 0 ? (k.broadcastReadPrevious / k.broadcastDeliveredPrevious) * 100 : null

  const cells: Stat[] = [
    {
      icon: ChatCircleIcon,
      tone: 'blue',
      label: t('waitingOnYou'),
      value: String(a.waiting),
      href: '/inbox?filter=waiting',
      footer: a.oldestWaitingSince ? (
        <span className={a.waitingOverTarget > 0 ? 'text-status-critical' : undefined}>
          {t('oldest', { wait: formatDuration(minutesBetween(a.oldestWaitingSince, now)) })}
        </span>
      ) : (
        t('allAnswered')
      ),
      aside: a.waitingOverTarget > 0 ? t('overTarget', { count: a.waitingOverTarget }) : undefined,
    },
    {
      icon: EnvelopeOpenIcon,
      tone: 'outline',
      label: tk('newConversations'),
      value: String(k.newConversations),
      footer: <Delta value={percentChange(k.newConversations, k.newConversationsPrevious)} />,
      aside: t('vsPrevious'),
    },
    {
      icon: ClockIcon,
      tone: 'outline',
      label: tk('medianReply'),
      value: median === null ? '—' : formatDuration(median),
      footer:
        median === null ? (
          t('noReplies')
        ) : (
          <Progress
            value={Math.min(100, (median / Math.max(1, target * 2)) * 100)}
            aria-label={t('targetLabel', { target: formatDuration(target) })}
            className="w-24"
          />
        ),
      aside: t('targetLabel', { target: formatDuration(target) }),
    },
    {
      icon: ChartBarIcon,
      tone: 'orange',
      label: tk('readRate'),
      value: readRate === null ? '—' : `${Math.round(readRate)}%`,
      footer: <Delta value={readRate !== null && readPrev !== null ? readRate - readPrev : null} />,
      aside: t('readOf', { read: k.broadcastRead, delivered: k.broadcastDelivered }),
    },
  ]

  return <StatStrip items={cells} />
}

/* ---------------- Priority queue ---------------- */

export function PriorityQueue({ data, now }: { data: DashboardOverview | null; now: number }) {
  const t = useTranslations('Dashboard.overview.today')
  const tq = useTranslations('Dashboard.overview.queue')
  const formatDuration = useFormatDuration()
  const names = new Map((data?.replies.team ?? []).map((m) => [m.userId, m.name]))
  const queue = data?.attention.queue ?? []

  return (
    <Card className="gap-0 py-0">
      <PanelHeader
        icon={ChatCircleIcon}
        title={t('priorityTitle')}
        count={data ? queue.length : undefined}
        action={
          <Link href="/inbox?filter=waiting" className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }))}>
            {tq('openInbox')}
            <CaretRightIcon />
          </Link>
        }
      />
      <CardContent className="p-2">
        {!data ? (
          <div className="space-y-2">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} className="h-14 w-full" />
            ))}
          </div>
        ) : queue.length === 0 ? (
          <Empty className="py-10">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <CheckCircleIcon />
              </EmptyMedia>
              <EmptyTitle>{tq('empty')}</EmptyTitle>
              <EmptyDescription>{tq('emptyHint')}</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <>
            <div className="hidden grid-cols-[minmax(0,1.6fr)_minmax(0,0.8fr)_minmax(0,1fr)_7rem] gap-3 px-3 pt-1 pb-2 text-xs text-muted-foreground md:grid">
              <span>{t('colCustomer')}</span>
              <span>{t('colWaiting')}</span>
              <span>{t('colWindow')}</span>
              <span />
            </div>
            <ItemGroup className="gap-1.5">
              {queue.map((q) => {
                const waited = minutesBetween(q.waitingSince, now)
                const left = (new Date(q.windowClosesAt).getTime() - now) / 60_000
                const closed = left <= 0
                const name = q.contactName || q.contactPhone || tq('unknownContact')
                const owner = q.assignedAgentId ? names.get(q.assignedAgentId) ?? tq('assigned') : tq('unassigned')
                return (
                  <Item key={q.conversationId} variant="muted" className="grid grid-cols-[minmax(0,1fr)_auto] gap-3 md:grid-cols-[minmax(0,1.6fr)_minmax(0,0.8fr)_minmax(0,1fr)_7rem]">
                    <div className="flex min-w-0 items-center gap-3">
                      <Avatar className="size-9">
                        {q.avatarUrl ? <AvatarImage src={q.avatarUrl} alt="" /> : null}
                        <AvatarFallback>{initialsOf(name)}</AvatarFallback>
                      </Avatar>
                      <ItemContent className="min-w-0">
                        <ItemTitle className="truncate text-sm">{name}</ItemTitle>
                        <ItemDescription className="truncate">
                          {q.preview || tq('noPreview')} · {q.handedOff ? tq('handedOff') : owner}
                        </ItemDescription>
                      </ItemContent>
                    </div>
                    <div className="hidden md:block">
                      <p className={cn('text-sm font-medium tabular-nums', WAIT_TEXT[waitTone(waited, data.replyTargetMinutes)])}>
                        {formatDuration(waited)}
                      </p>
                      <p className="text-xs text-muted-foreground">{t('since', { time: new Date(q.waitingSince).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) })}</p>
                    </div>
                    <div className="hidden min-w-0 md:block">
                      <Progress value={closed ? 0 : (left / DAY_MIN) * 100} aria-label={t('colWindow')} />
                      <p className={cn('mt-1 text-xs', closed || left < 120 ? 'text-status-critical' : 'text-muted-foreground')}>
                        {closed ? t('windowClosed') : t('windowLeft', { time: formatDuration(left) })}
                      </p>
                    </div>
                    <ItemActions className="justify-end">
                      <Link
                        href={`/inbox?c=${q.conversationId}`}
                        className={buttonVariants({ variant: closed ? 'outline' : 'default', size: 'sm' })}
                      >
                        {closed ? t('sendTemplate') : t('reply')}
                      </Link>
                    </ItemActions>
                  </Item>
                )
              })}
            </ItemGroup>
          </>
        )}
      </CardContent>
    </Card>
  )
}

/* ---------------- Needs attention ---------------- */

const ATTENTION_ICON: Record<AttentionItem['id'], Icon> = {
  failed: WarningIcon,
  flow: FlowArrowIcon,
  closing: TimerIcon,
  automations: LightningIcon,
  unassigned: UserPlusIcon,
  templates: LayoutIcon,
}

export function NeedsAttention({ data }: { data: DashboardOverview | null }) {
  const t = useTranslations('Dashboard.overview.today')
  const [failedOpen, setFailedOpen] = useState(false)
  const items = data ? buildAttentionItems(data) : []

  return (
    <Card className="gap-0 py-0">
      <PanelHeader
        icon={WarningIcon}
        tone={items.length ? 'critical' : 'outline'}
        title={t('attentionTitle')}
        count={items.length || undefined}
        countTone="destructive"
      />
      <CardContent className="p-2">
        {!data ? (
          <Skeleton className="h-40 w-full" />
        ) : items.length === 0 ? (
          <Empty className="py-8">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <CheckCircleIcon />
              </EmptyMedia>
              <EmptyTitle>{t('attentionEmpty')}</EmptyTitle>
              <EmptyDescription>{t('attentionEmptyHint')}</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <ItemGroup className="gap-1.5">
            {items.map((it) => {
              const action = t(`attention.${it.id}.action`)
              return (
                <Item key={it.id} variant="muted" className="items-start">
                  <ItemMedia>
                    <IconTile icon={ATTENTION_ICON[it.id]} tone={it.tone} />
                  </ItemMedia>
                  <ItemContent>
                    <ItemTitle className="text-sm">
                      {t(`attention.${it.id}.title`, { count: it.count, name: it.id === 'flow' ? it.name : '' })}
                    </ItemTitle>
                    <ItemDescription>
                      {it.id === 'failed' && it.reason ? it.reason : t(`attention.${it.id}.body`)}
                    </ItemDescription>
                    {'href' in it ? (
                      <Link href={it.href} className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-foreground hover:underline">
                        {action}
                        <ArrowRightIcon className="size-3" />
                      </Link>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setFailedOpen(true)}
                        className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-foreground hover:underline"
                      >
                        {action}
                        <ArrowRightIcon className="size-3" />
                      </button>
                    )}
                  </ItemContent>
                </Item>
              )
            })}
          </ItemGroup>
        )}
      </CardContent>
      {data && (
        <FailedMessagesDialog
          open={failedOpen}
          onOpenChange={setFailedOpen}
          messages={data.attention.failedMessages}
          total={data.attention.failed}
        />
      )}
    </Card>
  )
}

/* ---------------- Messages by hour (dot matrix) ---------------- */

const DOT_ROWS = 8

export function HourlyDots({ data, now }: { data: DashboardOverview | null; now: number }) {
  const t = useTranslations('Dashboard.overview.today')
  const hourly = data?.volume.hourly ?? []
  const max = Math.max(1, ...hourly)
  const current = new Date(now).getHours()
  const peak = hourly.length ? hourly.indexOf(Math.max(...hourly)) : -1
  const label = (h: number) => new Date(2000, 0, 1, h).toLocaleTimeString([], { hour: 'numeric' })

  return (
    <Card className="gap-0 py-0">
      <PanelHeader icon={ChartBarIcon} title={t('hourlyTitle')} />
      <CardContent className="p-4">
        {!data ? (
          <Skeleton className="h-32 w-full" />
        ) : (
          <>
            <p className="text-sm text-muted-foreground">
              {peak >= 0 && hourly[peak] > 0 ? t('hourlyPeak', { hour: label(peak) }) : t('hourlyNone')}
            </p>
            <div
              className="mt-3 grid gap-[3px]"
              style={{ gridTemplateColumns: `repeat(${hourly.length || 24}, minmax(0, 1fr))` }}
              role="img"
              aria-label={t('hourlyTitle')}
            >
              {(hourly.length ? hourly : Array(24).fill(0)).map((v: number, h: number) => {
                const filled = Math.round((v / max) * DOT_ROWS)
                return (
                  <div key={h} className="flex flex-col-reverse gap-[3px]" title={`${label(h)}: ${v.toFixed(1)}`}>
                    {Array.from({ length: DOT_ROWS }).map((_, r) => (
                      <span
                        key={r}
                        className={cn(
                          'aspect-square w-full rounded-full',
                          r < filled ? (h === current ? 'bg-orange-400' : 'bg-sky-500') : 'bg-muted',
                        )}
                      />
                    ))}
                  </div>
                )
              })}
            </div>
            <div className="mt-2 flex justify-between text-[11px] text-muted-foreground tabular-nums">
              {[0, 6, 12, 18, 23].map((h) => (
                <span key={h}>{label(h)}</span>
              ))}
            </div>
            <div className="mt-3 flex items-center gap-4 text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-full bg-sky-500" />{t('hourlyAvg')}</span>
              <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-full bg-orange-400" />{t('hourlyNow')}</span>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  )
}
