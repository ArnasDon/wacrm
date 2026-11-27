'use client'

/**
 * ef.chat core components. One visual language for every page, taken from
 * the Mise / Fixora refs (docs/design-refs/v2) and extended with record,
 * table and panel patterns rebuilt in that language. Spec: docs/DESIGN.md.
 *
 * Rules: canvas is warm grey; every block is a white Panel (16px radius,
 * hairline ring); rows inside panels sit on the `inset` surface; numbers are
 * large and light; colour only means something (blue/orange data, soft
 * green/amber/red state); actions are pills.
 */

import Link from 'next/link'
import type { ComponentType, ReactNode } from 'react'
import { ArrowRightIcon, CaretRightIcon, CheckIcon, MagnifyingGlassIcon } from '@phosphor-icons/react'

import { cn } from '@/lib/utils'

export type Icon = ComponentType<{ className?: string }>
export type Tone = 'neutral' | 'blue' | 'orange' | 'good' | 'warn' | 'bad'

/* ------------------------------------------------------------------ */
/* Atoms                                                               */
/* ------------------------------------------------------------------ */

const TILE: Record<Tone | 'solid-blue' | 'solid-orange', string> = {
  neutral: 'bg-card text-foreground ring-1 ring-line',
  blue: 'bg-accent-blue-soft text-accent-blue',
  orange: 'bg-accent-orange-soft text-accent-orange',
  good: 'bg-status-good/10 text-status-good',
  warn: 'bg-status-warning/12 text-status-warning',
  bad: 'bg-status-critical/10 text-status-critical',
  'solid-blue': 'bg-accent-blue text-white',
  'solid-orange': 'bg-accent-orange text-white',
}

/** Square icon tile. Neutral by default; tinted only when the tone carries meaning. */
export function IconTile({
  icon: I,
  tone = 'neutral',
  size = 'md',
  className,
}: {
  icon: Icon
  tone?: keyof typeof TILE
  size?: 'sm' | 'md' | 'lg'
  className?: string
}) {
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center justify-center',
        size === 'sm' && 'size-7 rounded-lg [&_svg]:size-4',
        size === 'md' && 'size-9 rounded-xl [&_svg]:size-[18px]',
        size === 'lg' && 'size-12 rounded-2xl [&_svg]:size-6',
        TILE[tone],
        className,
      )}
    >
      <I />
    </span>
  )
}

const CHIP: Record<Tone, { box: string; dot: string }> = {
  neutral: { box: 'bg-inset text-foreground ring-1 ring-line', dot: 'bg-muted-foreground' },
  blue: { box: 'bg-accent-blue-soft text-accent-blue', dot: 'bg-accent-blue' },
  orange: { box: 'bg-accent-orange-soft text-[oklch(0.55_0.14_55)]', dot: 'bg-accent-orange' },
  good: { box: 'bg-status-good/10 text-status-good', dot: 'bg-status-good' },
  warn: { box: 'bg-status-warning/12 text-status-warning', dot: 'bg-status-warning' },
  bad: { box: 'bg-status-critical/10 text-status-critical', dot: 'bg-status-critical' },
}

/** Status / category chip. `dot` for states, plain for labels. */
export function Chip({ tone = 'neutral', dot = false, children, className }: { tone?: Tone; dot?: boolean; children: ReactNode; className?: string }) {
  return (
    <span className={cn('inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium whitespace-nowrap', CHIP[tone].box, className)}>
      {dot && <span className={cn('size-1.5 rounded-full', CHIP[tone].dot)} />}
      {children}
    </span>
  )
}

/** Small white pill next to a big number ("+6%", "23 urgent", "of 48"). */
export function NumberPill({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span
      className={cn(
        'inline-flex h-6 items-center gap-1 rounded-full px-2.5 text-xs font-medium',
        tone === 'neutral' ? 'bg-card text-foreground ring-1 ring-line' : CHIP[tone].box,
      )}
    >
      {children}
    </span>
  )
}

/* ------------------------------------------------------------------ */
/* Page structure                                                      */
/* ------------------------------------------------------------------ */

/** Page title 30px, one line of context, actions on the right. */
export function PageHeader({
  title,
  context,
  back,
  chips,
  actions,
}: {
  title: ReactNode
  context?: ReactNode
  back?: ReactNode
  chips?: ReactNode
  actions?: ReactNode
}) {
  return (
    <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
      <div className="flex min-w-0 items-start gap-3">
        {back}
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="truncate text-[30px] leading-9 font-normal tracking-tight text-foreground">{title}</h1>
            {chips}
          </div>
          {context && <p className="mt-1 text-[15px] text-muted-foreground">{context}</p>}
        </div>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  )
}

/** Pill search field, the same one on every page. */
export function SearchPill({
  value,
  onChange,
  placeholder,
  className,
}: {
  value: string
  onChange: (v: string) => void
  placeholder: string
  className?: string
}) {
  return (
    <label className={cn('flex h-9 items-center gap-2 rounded-full bg-card px-3.5 ring-1 ring-line focus-within:ring-2 focus-within:ring-ring/40', className)}>
      <MagnifyingGlassIcon className="size-4 shrink-0 text-muted-foreground" />
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
      />
    </label>
  )
}

/** Segmented control: views with counts ("All 48 · At risk 3"). */
export function Segmented<T extends string>({
  value,
  onChange,
  items,
  className,
  label,
}: {
  value: T
  onChange: (v: T) => void
  items: { value: T; label: ReactNode; count?: number; icon?: Icon }[]
  className?: string
  label?: string
}) {
  return (
    <div role="tablist" aria-label={label} className={cn('inline-flex max-w-full gap-0.5 overflow-x-auto rounded-full bg-inset p-1 ring-1 ring-line', className)}>
      {items.map((it) => {
        const on = it.value === value
        return (
          <button
            key={it.value}
            type="button"
            role="tab"
            aria-selected={on}
            onClick={() => onChange(it.value)}
            className={cn(
              'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-sm transition-colors',
              on ? 'bg-card font-medium text-foreground shadow-sm ring-1 ring-line' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {it.icon && <it.icon className="size-4" />}
            {it.label}
            {it.count !== undefined && <span className="text-muted-foreground tabular-nums">{it.count}</span>}
          </button>
        )
      })}
    </div>
  )
}

/** Row under the header: views left, filters/actions right. */
export function Toolbar({ children, end }: { children?: ReactNode; end?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {children}
      {end && <div className="ml-auto flex flex-wrap items-center gap-2">{end}</div>}
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Numbers                                                             */
/* ------------------------------------------------------------------ */

export type Stat = { label: string; value: ReactNode; pill?: ReactNode; pillTone?: Tone; note?: ReactNode; href?: string }

/** Fixora KPI row: label, big light number, pill. Sits on the canvas. */
export function StatRow({ items }: { items: Stat[] }) {
  return (
    <div className={cn('grid grid-cols-2 gap-x-8 gap-y-6', items.length >= 4 ? 'lg:grid-cols-4' : 'lg:grid-cols-3')}>
      {items.map((s) => {
        const body = (
          <>
            <p className="text-[15px] text-muted-foreground">{s.label}</p>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="text-[38px] leading-none font-light tracking-tight tabular-nums">{s.value}</span>
              {s.pill && <NumberPill tone={s.pillTone}>{s.pill}</NumberPill>}
            </div>
            {s.note && <p className="mt-2 text-sm text-muted-foreground">{s.note}</p>}
          </>
        )
        return s.href ? (
          <Link key={s.label} href={s.href} className="min-w-0 rounded-xl transition-opacity hover:opacity-75">
            {body}
          </Link>
        ) : (
          <div key={s.label} className="min-w-0">
            {body}
          </div>
        )
      })}
    </div>
  )
}

/** Mise block bar: N blocks, filled share in ink, problem share in red. */
export function BlockBar({ value, of, bad = 0, blocks = 40, label }: { value: number; of: number; bad?: number; blocks?: number; label: string }) {
  const total = Math.max(of, 1)
  const done = Math.round((value / total) * blocks)
  const red = Math.round((bad / total) * blocks)
  return (
    <div className="flex gap-[3px]" role="img" aria-label={label}>
      {Array.from({ length: blocks }).map((_, i) => (
        <span
          key={i}
          className={cn('h-3 flex-1 rounded-[3px]', i < done ? 'bg-foreground' : i < done + red ? 'bg-status-critical' : 'bg-inset ring-1 ring-line ring-inset')}
        />
      ))}
    </div>
  )
}

/** One stacked bar + legend with amounts (where everything is now). */
export function SegmentBar({ parts, label }: { parts: { label: string; value: number; className: string }[]; label: string }) {
  const total = parts.reduce((n, p) => n + p.value, 0)
  return (
    <div>
      <div className="flex h-2.5 w-full gap-0.5 overflow-hidden rounded-full bg-inset" role="img" aria-label={label}>
        {total > 0 && parts.map((p) => (p.value > 0 ? <div key={p.label} className={p.className} style={{ flexGrow: p.value }} /> : null))}
      </div>
      <div className="mt-3 flex flex-wrap gap-x-6 gap-y-2">
        {parts.map((p) => (
          <div key={p.label} className="text-sm">
            <p className="flex items-center gap-1.5 text-muted-foreground">
              <span className={cn('size-2 rounded-full', p.className)} />
              {p.label}
            </p>
            <p className="mt-0.5 text-lg tabular-nums">{p.value.toLocaleString()}</p>
          </div>
        ))}
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Panels                                                              */
/* ------------------------------------------------------------------ */

/** The white card every block lives in. Header: icon tile, title, count, action. */
export function Panel({
  icon,
  iconTone,
  title,
  count,
  action,
  children,
  flush = false,
  className,
}: {
  icon?: Icon
  iconTone?: keyof typeof TILE
  title?: ReactNode
  count?: ReactNode
  action?: ReactNode
  children: ReactNode
  flush?: boolean
  className?: string
}) {
  return (
    <section className={cn('flex min-w-0 flex-col overflow-hidden rounded-2xl bg-card ring-1 ring-line', className)}>
      {title && (
        <header className="flex min-h-14 items-center gap-3 border-b border-line px-5 py-3">
          {icon && <IconTile icon={icon} tone={iconTone} size="sm" />}
          <h2 className="truncate text-base font-medium text-foreground">{title}</h2>
          {count !== undefined && <Chip>{count}</Chip>}
          {action && <div className="ml-auto flex shrink-0 items-center gap-2">{action}</div>}
        </header>
      )}
      <div className={cn('min-h-0 flex-1', !flush && 'p-5')}>{children}</div>
    </section>
  )
}

/** "View all ›" link used in panel headers. */
export function PanelLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="inline-flex items-center gap-1 text-sm font-medium text-foreground hover:underline">
      {children}
      <CaretRightIcon className="size-3.5" />
    </Link>
  )
}

/** Mise inset rows inside a panel: media, text, middle columns, action. */
export function RowList({ children, className }: { children: ReactNode; className?: string }) {
  return <ul className={cn('flex flex-col gap-1.5 p-2', className)}>{children}</ul>
}

export function Row({
  media,
  title,
  sub,
  middle,
  end,
  href,
  onClick,
  selected,
}: {
  media?: ReactNode
  title: ReactNode
  sub?: ReactNode
  middle?: ReactNode
  end?: ReactNode
  href?: string
  onClick?: () => void
  selected?: boolean
}) {
  const inner = (
    <div
      className={cn(
        'flex items-center gap-3 rounded-xl px-3 py-2.5 transition-colors',
        selected ? 'bg-card ring-2 ring-foreground' : 'bg-inset hover:bg-muted',
      )}
    >
      {media}
      <div className="min-w-0 flex-1">
        <p className="truncate text-[15px] font-medium text-foreground">{title}</p>
        {sub && <p className="truncate text-sm text-muted-foreground">{sub}</p>}
      </div>
      {middle && <div className="hidden shrink-0 items-center gap-6 md:flex">{middle}</div>}
      {end && <div className="flex shrink-0 items-center gap-2">{end}</div>}
    </div>
  )
  return (
    <li>
      {href ? (
        <Link href={href} className="block rounded-xl">
          {inner}
        </Link>
      ) : onClick ? (
        <button type="button" onClick={onClick} className="block w-full rounded-xl text-left">
          {inner}
        </button>
      ) : (
        inner
      )}
    </li>
  )
}

/** Label / value list with icons (record pages, side panels). */
export function KeyValues({ items }: { items: { icon?: Icon; label: string; value: ReactNode }[] }) {
  return (
    <dl className="grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)] gap-x-4 gap-y-3.5 text-[15px]">
      {items.map(({ icon: I, label, value }) => (
        <div key={label} className="contents">
          <dt className="flex items-center gap-2 text-muted-foreground">
            {I && <I className="size-4" />}
            {label}
          </dt>
          <dd className="min-w-0 truncate text-foreground">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

/** Tinted note with an icon, a line of text and one action (Needs attention, warnings). */
export function Callout({
  tone = 'blue',
  icon,
  title,
  children,
  action,
}: {
  tone?: Tone
  icon: Icon
  title: ReactNode
  children?: ReactNode
  action?: { label: string; href?: string; onClick?: () => void }
}) {
  const box =
    tone === 'bad'
      ? 'bg-status-critical/6 ring-status-critical/20'
      : tone === 'warn'
        ? 'bg-status-warning/8 ring-status-warning/25'
        : tone === 'good'
          ? 'bg-status-good/6 ring-status-good/20'
          : tone === 'orange'
            ? 'bg-accent-orange-soft ring-accent-orange/25'
            : 'bg-accent-blue-soft ring-accent-blue/20'
  const actionEl = action ? (
    action.href ? (
      <Link href={action.href} className="mt-2 inline-flex items-center gap-1 text-sm font-medium hover:underline">
        {action.label}
        <ArrowRightIcon className="size-3.5" />
      </Link>
    ) : (
      <button type="button" onClick={action.onClick} className="mt-2 inline-flex items-center gap-1 text-sm font-medium hover:underline">
        {action.label}
        <ArrowRightIcon className="size-3.5" />
      </button>
    )
  ) : null
  return (
    <div className={cn('flex gap-3 rounded-xl p-3.5 ring-1', box)}>
      <IconTile icon={icon} tone={tone === 'neutral' ? 'neutral' : tone} size="sm" className="bg-card" />
      <div className="min-w-0 flex-1">
        <p className="text-[15px] font-medium text-foreground">{title}</p>
        {children && <div className="mt-0.5 text-sm text-muted-foreground">{children}</div>}
        {actionEl}
      </div>
    </div>
  )
}

/** Mise step tiles: Done / In progress / Next. */
export function StepTiles({
  steps,
}: {
  steps: { title: ReactNode; state: 'done' | 'active' | 'next'; stateLabel: string; value?: ReactNode; note?: ReactNode }[]
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {steps.map((s, i) => (
        <div key={i} className={cn('rounded-xl p-4', s.state === 'active' ? 'bg-card ring-2 ring-foreground' : 'bg-inset ring-1 ring-line')}>
          <div className="flex items-center gap-2">
            <span
              className={cn(
                'flex size-6 items-center justify-center rounded-md text-xs font-medium',
                s.state === 'done' ? 'bg-status-good text-white' : 'bg-card ring-1 ring-line',
              )}
            >
              {s.state === 'done' ? <CheckIcon className="size-3.5" /> : i + 1}
            </span>
            <span className="text-[15px] font-medium">{s.title}</span>
            <Chip tone={s.state === 'done' ? 'good' : s.state === 'active' ? 'warn' : 'neutral'} dot={s.state === 'active'} className="ml-auto">
              {s.stateLabel}
            </Chip>
          </div>
          {s.value !== undefined && <p className="mt-3 text-2xl font-light tabular-nums">{s.value}</p>}
          {s.note && <p className="mt-0.5 text-sm text-muted-foreground">{s.note}</p>}
        </div>
      ))}
    </div>
  )
}

/** One line + one action. No illustrations. */
export function EmptyPanel({ icon, title, hint, action }: { icon: Icon; title: string; hint?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center px-6 py-14 text-center">
      <IconTile icon={icon} size="lg" />
      <p className="mt-4 text-base font-medium">{title}</p>
      {hint && <p className="mt-1 max-w-sm text-sm text-muted-foreground">{hint}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Tables                                                              */
/* ------------------------------------------------------------------ */

/**
 * Table styling for data sheets inside a flush Panel: 13px muted headers
 * with icons, 56px rows, hairlines, inset hover. Use with ui/table parts.
 */
export const SHEET = {
  table: 'text-[15px]',
  headRow: 'border-line hover:bg-transparent [&>th]:h-11 [&>th]:bg-inset [&>th]:text-[13px] [&>th]:font-medium [&>th]:text-muted-foreground',
  row: 'border-line [&>td]:h-14 hover:bg-inset data-[state=selected]:bg-accent-blue-soft',
}

export function HeadLabel({ icon: I, children }: { icon?: Icon; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      {I && <I className="size-4" />}
      {children}
    </span>
  )
}

/** Square colour marker + value, dash for zero (sheet cells). */
export function Marker({ value, className }: { value: number; className: string }) {
  if (!value) return <span className="text-muted-foreground">—</span>
  return (
    <span className="inline-flex items-center gap-2 tabular-nums">
      <span className={cn('size-2.5 rounded-[3px]', className)} />
      {value.toLocaleString()}
    </span>
  )
}
