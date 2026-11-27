import type { Icon as PhosphorIcon } from "@phosphor-icons/react";
import { ArrowDownRightIcon as ArrowDownRight, ArrowUpRightIcon as ArrowUpRight } from "@phosphor-icons/react/ssr";
import { TONE } from "@/lib/status-tones";
import { cn } from "@/lib/utils";

/**
 * ef.chat design system: data atoms. Colour always means something here:
 * a tone names a state (good / warn / bad / info) or a category (violet,
 * orange, ...). Spec: docs/DESIGN.md.
 */
export type Tone = keyof typeof TONE;

const DOT: Record<Tone, string> = {
  neutral: "bg-zinc-400",
  info: "bg-sky-500",
  warn: "bg-amber-500",
  good: "bg-emerald-500",
  bad: "bg-rose-500",
  violet: "bg-violet-500",
  orange: "bg-orange-500",
};

// Icon chips: one step stronger than pills so they read as category markers.
const CHIP: Record<Tone, string> = {
  neutral: "bg-zinc-100 text-zinc-700 dark:bg-white/10 dark:text-zinc-200",
  info: "bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300",
  warn: "bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300",
  good: "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300",
  bad: "bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300",
  violet: "bg-violet-100 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300",
  orange: "bg-orange-100 text-orange-700 dark:bg-orange-500/15 dark:text-orange-300",
};

/** Status pill: soft fill, strong text, optional dot. */
export function Pill({
  tone = "neutral",
  dot = true,
  className,
  children,
}: {
  tone?: Tone;
  dot?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <span
      className={cn(
        "inline-flex h-[22px] shrink-0 items-center gap-1.5 rounded-md border px-2 text-xs font-medium whitespace-nowrap",
        TONE[tone],
        className,
      )}
    >
      {dot && <span className={cn("size-1.5 rounded-full", DOT[tone])} />}
      {children}
    </span>
  );
}

/** Tinted square holding an icon. Marks a category (channel, step type, metric). */
export function IconChip({
  icon: Icon,
  tone = "neutral",
  size = "md",
  className,
}: {
  icon: PhosphorIcon;
  tone?: Tone;
  size?: "sm" | "md" | "lg";
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-lg",
        size === "sm" && "size-6 [&_svg]:size-3.5",
        size === "md" && "size-8 [&_svg]:size-4",
        size === "lg" && "size-10 [&_svg]:size-5",
        CHIP[tone],
        className,
      )}
    >
      <Icon />
    </span>
  );
}

/** Change vs previous period. Positive is good unless `invert` (e.g. failures). */
export function Delta({ value, invert = false }: { value: number; invert?: boolean }) {
  const up = value >= 0;
  const good = invert ? !up : up;
  const Arrow = up ? ArrowUpRight : ArrowDownRight;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-xs font-semibold tabular-nums",
        good ? TONE.good : TONE.bad,
      )}
    >
      <Arrow className="size-3" />
      {Math.abs(value).toLocaleString(undefined, { maximumFractionDigits: 1 })}%
    </span>
  );
}

/** KPI tile: icon chip, label, big number, delta + comparison line. */
export function StatCard({
  icon,
  tone = "neutral",
  label,
  value,
  delta,
  invertDelta,
  hint,
  className,
}: {
  icon: PhosphorIcon;
  tone?: Tone;
  label: string;
  value: React.ReactNode;
  delta?: number;
  invertDelta?: boolean;
  hint?: string;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col gap-3 rounded-xl border border-border bg-card p-4 shadow-card", className)}>
      <div className="flex items-center gap-2.5">
        <IconChip icon={icon} tone={tone} />
        <span className="text-[13px] font-medium text-muted-foreground">{label}</span>
      </div>
      <div className="flex items-end gap-2">
        <span className="text-2xl font-semibold tracking-tight text-foreground tabular-nums">{value}</span>
        {delta !== undefined && <Delta value={delta} invert={invertDelta} />}
      </div>
      {hint && <span className="-mt-1.5 text-xs text-muted-foreground">{hint}</span>}
    </div>
  );
}

/** Label / value rows for detail panels ("Status", "Owner", "Last seen"). */
export function KeyValues({
  items,
  className,
}: {
  items: { label: string; value: React.ReactNode; icon?: PhosphorIcon }[];
  className?: string;
}) {
  return (
    <dl className={cn("grid grid-cols-[minmax(0,8rem)_minmax(0,1fr)] gap-x-3 gap-y-2.5 text-[13px]", className)}>
      {items.map(({ label, value, icon: Icon }) => (
        <div key={label} className="contents">
          <dt className="flex items-center gap-1.5 text-muted-foreground">
            {Icon && <Icon className="size-3.5" />}
            {label}
          </dt>
          <dd className="min-w-0 truncate text-foreground">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export type TimelineItem = {
  id: string;
  icon: PhosphorIcon;
  tone?: Tone;
  title: React.ReactNode;
  time: string;
  body?: React.ReactNode;
};

/** Activity feed: icon chip on a rail, title + time, optional boxed detail. */
export function Timeline({ items, className }: { items: TimelineItem[]; className?: string }) {
  return (
    <ol className={cn("relative", className)}>
      {items.map((item, i) => (
        <li key={item.id} className="relative flex gap-3 pb-5 last:pb-0">
          {i < items.length - 1 && (
            <span aria-hidden className="absolute top-7 bottom-0 left-3 w-px bg-border" />
          )}
          <IconChip icon={item.icon} tone={item.tone} size="sm" className="relative rounded-full" />
          <div className="min-w-0 flex-1 pt-0.5">
            <p className="text-[13px] font-medium text-foreground">{item.title}</p>
            <p className="text-xs text-muted-foreground">{item.time}</p>
            {item.body && (
              <div className="mt-2 rounded-lg border border-border bg-card-2 p-3 text-[13px] text-foreground">
                {item.body}
              </div>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}
