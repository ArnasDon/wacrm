'use client'

import Link from 'next/link'
import type { ComponentType, ReactNode } from 'react'

import { Badge } from '@/components/ui/badge'
import { CardAction, CardHeader, CardTitle } from '@/components/ui/card'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { cn } from '@/lib/utils'

/**
 * Page building blocks shared by every screen (refs: docs/design-refs/v2).
 * Thin compositions of shadcn parts so all pages read the same way:
 * PageHeader -> optional StatStrip -> ViewTabs -> white Cards with PanelHeader.
 */

export type PageIcon = ComponentType<{ className?: string }>
export type TileTone = 'blue' | 'orange' | 'violet' | 'green' | 'outline' | 'critical' | 'serious' | 'warning' | 'good'

// Fixora palette: tiles are outlined and quiet; only info/AI (blue) and
// problems get colour. Old tone names map onto these so callers stay valid.
const OUTLINE = 'bg-card text-foreground ring-1 ring-border'
const TILE: Record<TileTone, string> = {
  blue: 'bg-sky-600 text-white',
  orange: OUTLINE,
  violet: OUTLINE,
  green: OUTLINE,
  outline: OUTLINE,
  critical: 'bg-status-critical/10 text-status-critical ring-1 ring-status-critical/20',
  serious: 'bg-status-serious/10 text-status-serious ring-1 ring-status-serious/20',
  warning: 'bg-status-warning/12 text-status-warning ring-1 ring-status-warning/25',
  good: OUTLINE,
}

/** Small rounded square holding an icon; the colour marks the kind of thing. */
export function IconTile({ icon: I, tone = 'outline', className }: { icon: PageIcon; tone?: TileTone; className?: string }) {
  return (
    <span className={cn('inline-flex size-8 shrink-0 items-center justify-center rounded-lg', TILE[tone], className)}>
      <I className="size-[18px]" />
    </span>
  )
}

/** Fixora-style header: large title, one line of context, actions on the right. */
export function PageHeader({
  title,
  meta,
  description,
  actions,
  className,
}: {
  /** Kept for callers; the Fixora header shows no icon. */
  icon?: PageIcon
  title: ReactNode
  meta?: ReactNode
  description?: ReactNode
  actions?: ReactNode
  className?: string
}) {
  return (
    <div className={cn('flex flex-wrap items-start justify-between gap-x-6 gap-y-3', className)}>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h1 className="text-[28px] leading-tight font-normal tracking-tight text-foreground">{title}</h1>
          {meta && <span className="text-sm text-muted-foreground">{meta}</span>}
        </div>
        {description && <p className="mt-1 text-[15px] text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}

export type Stat = {
  icon: PageIcon
  tone?: TileTone
  label: string
  value: ReactNode
  footer?: ReactNode
  aside?: ReactNode
  href?: string
}

/** Fixora KPI row: label, big number with a small pill, sitting on the canvas. */
export function StatStrip({ items, className }: { items: Stat[]; className?: string }) {
  const cols = items.length >= 4 ? 'lg:grid-cols-4' : items.length === 3 ? 'lg:grid-cols-3' : 'lg:grid-cols-2'
  return (
    <div className={cn('grid grid-cols-2 gap-x-6 gap-y-5', cols, className)}>
      {items.map((c) => {
        const body = (
          <>
            <p className="text-[15px] text-muted-foreground">{c.label}</p>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="text-4xl leading-none font-normal tracking-tight text-foreground tabular-nums">{c.value}</span>
              {c.aside && (
                <span className="rounded-full bg-card px-2.5 py-1 text-xs font-medium text-foreground ring-1 ring-border">{c.aside}</span>
              )}
            </div>
            {c.footer && <div className="mt-2 flex items-center gap-1.5 text-sm text-muted-foreground">{c.footer}</div>}
          </>
        )
        return c.href ? (
          <Link key={c.label} href={c.href} className="min-w-0 rounded-lg transition-opacity hover:opacity-80">
            {body}
          </Link>
        ) : (
          <div key={c.label} className="min-w-0">
            {body}
          </div>
        )
      })}
    </div>
  )
}

/** Card header row: icon tile, title, count, one action. */
export function PanelHeader({
  icon,
  tone,
  title,
  count,
  countTone = 'outline',
  action,
  className,
}: {
  icon?: PageIcon
  tone?: TileTone
  title: ReactNode
  count?: number
  countTone?: 'outline' | 'destructive' | 'secondary'
  action?: ReactNode
  className?: string
}) {
  return (
    <CardHeader className={cn('border-b border-border py-3.5', className)}>
      <CardTitle className="flex min-w-0 items-center gap-3 text-base font-medium">
        {icon && <IconTile icon={icon} tone={tone} />}
        <span className="truncate">{title}</span>
        {count !== undefined && <Badge variant={countTone}>{count}</Badge>}
      </CardTitle>
      {action && <CardAction>{action}</CardAction>}
    </CardHeader>
  )
}

export type ViewTab<T extends string> = { value: T; label: string; count?: number; icon?: PageIcon }

/** Saved views as tabs with counts ("All 48 · At risk 3 · Watch 7"). */
export function ViewTabs<T extends string>({
  value,
  onChange,
  items,
  className,
}: {
  value: T
  onChange: (v: T) => void
  items: ViewTab<T>[]
  className?: string
}) {
  return (
    <Tabs value={value} onValueChange={(v) => onChange(v as T)} className={cn('max-w-full overflow-x-auto', className)}>
      <TabsList className="h-10 rounded-full p-1">
        {items.map((it) => (
          <TabsTrigger key={it.value} value={it.value} className="gap-1.5 rounded-full px-3.5 text-sm">
            {it.icon && <it.icon className="size-3.5" />}
            {it.label}
            {it.count !== undefined && <span className="text-muted-foreground tabular-nums">{it.count}</span>}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  )
}
