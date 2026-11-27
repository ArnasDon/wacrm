'use client'

import type { ReactNode } from 'react'
import { ArrowDownIcon as ArrowDown, ArrowUpIcon as ArrowUp, InfoIcon as Info, MinusIcon as Minus } from "@phosphor-icons/react";
import { useTranslations } from 'next-intl'

import { Card, CardAction, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import type { Change } from '@/lib/dashboard/overview'
import { cn } from '@/lib/utils'
import { Skeleton } from './skeleton'

const TONE_CLASS = {
  good: 'bg-status-good/12 text-status-good',
  bad: 'bg-status-critical/12 text-status-critical',
  neutral: 'bg-muted text-muted-foreground',
} as const

export function DeltaBadge({ change }: { change: Change }) {
  const t = useTranslations('Dashboard.overview.kpi')
  const Icon = change.trend === 'up' ? ArrowUp : change.trend === 'down' ? ArrowDown : Minus
  const label =
    change.percent == null
      ? change.trend === 'flat'
        ? t('noComparison')
        : t('new')
      : `${Math.abs(change.percent)}%`
  const srLabel =
    change.tone === 'good' ? t('better') : change.tone === 'bad' ? t('worse') : t('unchanged')
  return (
    <span
      className={cn(
        'inline-flex h-5 shrink-0 items-center gap-1 rounded-4xl border border-border px-2 text-xs font-medium whitespace-nowrap tabular-nums',
        TONE_CLASS[change.tone],
      )}
    >
      <Icon className="size-3" aria-hidden />
      {label}
      <span className="sr-only">{srLabel}</span>
    </span>
  )
}

export function KpiTile({
  title,
  info,
  value,
  unit,
  change,
  comparisonLabel,
  footer,
}: {
  title: string
  info: string
  value: ReactNode
  unit?: ReactNode
  change: Change
  comparisonLabel: string
  footer: ReactNode
}) {
  // shadcn dashboard-01 "section card" layout: label + big value, trend
  // badge top-right, comparison + mini chart in the footer.
  return (
    <Card className="@container/card gap-3">
      <CardHeader>
        <CardDescription className="flex items-center gap-1.5">
          <span className="truncate">{title}</span>
          <Tooltip>
            <TooltipTrigger
              className="inline-flex shrink-0 rounded-full text-muted-foreground/70 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              aria-label={info}
            >
              <Info className="size-3.5" />
            </TooltipTrigger>
            <TooltipContent>{info}</TooltipContent>
          </Tooltip>
        </CardDescription>
        <CardTitle className="text-2xl font-semibold tabular-nums @[250px]/card:text-3xl">
          {value}
          {unit ? <span className="ml-1.5 text-sm font-medium text-muted-foreground">{unit}</span> : null}
        </CardTitle>
        <CardAction>
          <DeltaBadge change={change} />
        </CardAction>
      </CardHeader>
      <CardFooter className="flex-col items-stretch gap-1.5 text-sm">
        <span className="truncate text-muted-foreground">{comparisonLabel}</span>
        {footer}
      </CardFooter>
    </Card>
  )
}

export function KpiTileSkeleton() {
  return (
    <Card className="gap-3">
      <CardHeader>
        <Skeleton className="h-3 w-24" />
        <Skeleton className="h-8 w-20" />
      </CardHeader>
      <CardFooter className="flex-col items-stretch gap-2">
        <Skeleton className="h-4 w-28" />
        <Skeleton className="h-9 w-full" />
      </CardFooter>
    </Card>
  )
}

export function TargetBar({ value, target }: { value: number | null; target: number }) {
  const t = useTranslations('Dashboard.overview.kpi')
  const max = target * 2
  const fill = value == null ? 0 : Math.min(100, (value / max) * 100)
  const onTarget = value != null && value <= target
  return (
    <div className="pt-1.5" role="img" aria-label={t('target', { minutes: target })}>
      <div className="relative h-2 rounded-full bg-muted">
        <div
          className={cn('absolute inset-y-0 left-0 rounded-full', onTarget ? 'bg-status-good' : 'bg-status-serious')}
          style={{ width: `${fill}%` }}
        />
        <div className="absolute -inset-y-1 left-1/2 w-0.5 rounded-full bg-foreground/70" />
      </div>
      <div className="mt-1.5 flex justify-between text-[11px] text-muted-foreground tabular-nums">
        <span>0</span>
        <span>{t('target', { minutes: target })}</span>
        <span>{t('targetMax', { minutes: max })}</span>
      </div>
    </div>
  )
}
