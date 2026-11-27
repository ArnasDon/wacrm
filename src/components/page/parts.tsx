'use client'

import Link from 'next/link'
import type { ComponentType, ReactNode } from 'react'
import { CaretRightIcon } from '@phosphor-icons/react'

import { Badge } from '@/components/ui/badge'
import { Card, CardAction, CardHeader, CardTitle } from '@/components/ui/card'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { cn } from '@/lib/utils'

/**
 * Page building blocks shared by every screen (refs: docs/design-refs/v2).
 * Thin compositions of shadcn parts so all pages read the same way:
 * PageHeader -> optional StatStrip -> ViewTabs -> white Cards with PanelHeader.
 */

export type PageIcon = ComponentType<{ className?: string }>
export type TileTone = 'blue' | 'orange' | 'violet' | 'green' | 'outline' | 'critical' | 'serious' | 'warning' | 'good'

const TILE: Record<TileTone, string> = {
  blue: 'bg-sky-500 text-white',
  orange: 'bg-orange-400 text-white',
  violet: 'bg-violet-500 text-white',
  green: 'bg-emerald-500 text-white',
  outline: 'bg-card text-foreground ring-1 ring-border',
  critical: 'bg-status-critical/12 text-status-critical ring-1 ring-status-critical/20',
  serious: 'bg-status-serious/12 text-status-serious ring-1 ring-status-serious/20',
  warning: 'bg-status-warning/14 text-status-warning ring-1 ring-status-warning/25',
  good: 'bg-status-good/12 text-status-good ring-1 ring-status-good/20',
}

/** Small rounded square holding an icon; the colour marks the kind of thing. */
export function IconTile({ icon: I, tone = 'outline', className }: { icon: PageIcon; tone?: TileTone; className?: string }) {
  return (
    <span className={cn('inline-flex size-7 shrink-0 items-center justify-center rounded-md', TILE[tone], className)}>
      <I className="size-4" />
    </span>
  )
}

/** Mise-style header: icon, title, one line of context, actions on the right. */
export function PageHeader({
  icon,
  title,
  meta,
  description,
  actions,
  className,
}: {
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
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          {icon && <IconTile icon={icon} />}
          <h1 className="font-heading text-xl font-medium tracking-tight text-foreground">{title}</h1>
          {meta && <span className="text-sm text-muted-foreground">{meta}</span>}
        </div>
        {description && <p className="mt-1.5 text-sm text-muted-foreground">{description}</p>}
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

/** One card split into 2 (mobile) or N (desktop) number cells. */
export function StatStrip({ items, className }: { items: Stat[]; className?: string }) {
  const cols = items.length >= 4 ? 'xl:grid-cols-4' : items.length === 3 ? 'xl:grid-cols-3' : 'xl:grid-cols-2'
  return (
    <Card className={cn('grid grid-cols-2 gap-px bg-border py-0 [&>*:last-child:nth-child(odd)]:col-span-2 xl:[&>*:last-child:nth-child(odd)]:col-span-1', cols, className)}>
      {items.map((c) => {
        const body = (
          <>
            <div className="flex items-center gap-2.5 border-b border-border px-4 py-3">
              <IconTile icon={c.icon} tone={c.tone ?? 'outline'} />
              <span className="truncate text-sm font-medium text-foreground">{c.label}</span>
              {c.href && <CaretRightIcon className="ml-auto size-3.5 shrink-0 text-muted-foreground" />}
            </div>
            <div className="px-4 pt-3 pb-4">
              <div className="font-heading text-2xl font-medium tracking-tight text-foreground tabular-nums sm:text-3xl">{c.value}</div>
              {(c.footer || c.aside) && (
                <div className="mt-2 flex items-center justify-between gap-3 text-xs text-muted-foreground">
                  <span className="flex min-w-0 items-center gap-1.5">{c.footer}</span>
                  {c.aside && <span className="hidden truncate sm:inline">{c.aside}</span>}
                </div>
              )}
            </div>
          </>
        )
        return c.href ? (
          <Link key={c.label} href={c.href} className="min-w-0 bg-card transition-colors hover:bg-muted/40">
            {body}
          </Link>
        ) : (
          <div key={c.label} className="min-w-0 bg-card">
            {body}
          </div>
        )
      })}
    </Card>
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
    <CardHeader className={cn('border-b border-border py-3', className)}>
      <CardTitle className="flex min-w-0 items-center gap-2.5 text-sm">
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
      <TabsList>
        {items.map((it) => (
          <TabsTrigger key={it.value} value={it.value} className="gap-1.5 px-3">
            {it.icon && <it.icon className="size-3.5" />}
            {it.label}
            {it.count !== undefined && <span className="text-muted-foreground tabular-nums">{it.count}</span>}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  )
}
