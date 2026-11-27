import type { Icon as PhosphorIcon } from "@phosphor-icons/react";
import { cn } from "@/lib/utils";

/**
 * ef.chat design system: page structure. Every screen is a PageHeader,
 * an optional Toolbar, then content in Panels on the grey canvas.
 * Nothing sits loose on the canvas. Spec: docs/DESIGN.md.
 */

export function PageHeader({
  title,
  description,
  actions,
  className,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-wrap items-end justify-between gap-x-6 gap-y-3", className)}>
      <div className="min-w-0">
        <h1 className="text-xl font-semibold tracking-tight text-foreground text-balance">{title}</h1>
        {description && <p className="mt-1 text-[13px] text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/** Row of view / filter / sort controls left, secondary actions right. */
export function Toolbar({
  children,
  end,
  className,
}: {
  children?: React.ReactNode;
  end?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-wrap items-center gap-2", className)}>
      {children}
      {end && <div className="ml-auto flex flex-wrap items-center gap-2">{end}</div>}
    </div>
  );
}

/**
 * The white card every block lives in. Header row (icon, title, count,
 * actions) is separated by a hairline so the title always reads first.
 */
export function Panel({
  title,
  icon: Icon,
  count,
  description,
  actions,
  flush = false,
  className,
  bodyClassName,
  children,
}: {
  title?: React.ReactNode;
  icon?: PhosphorIcon;
  count?: number;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  /** Body without padding: tables and lists that run edge to edge. */
  flush?: boolean;
  className?: string;
  bodyClassName?: string;
  children: React.ReactNode;
}) {
  return (
    <section className={cn("flex min-w-0 flex-col rounded-xl border border-border bg-card shadow-card", className)}>
      {title && (
        <header className="flex min-h-12 items-center gap-2 border-b border-border px-4 py-2.5">
          {Icon && <Icon className="size-4 text-muted-foreground" />}
          <div className="min-w-0">
            <h2 className="flex items-center gap-1.5 truncate text-sm font-semibold text-foreground">
              {title}
              {count !== undefined && (
                <span className="rounded-md bg-muted px-1.5 text-xs font-medium tabular-nums text-muted-foreground">{count}</span>
              )}
            </h2>
            {description && <p className="truncate text-xs text-muted-foreground">{description}</p>}
          </div>
          {actions && <div className="ml-auto flex shrink-0 items-center gap-1">{actions}</div>}
        </header>
      )}
      <div className={cn("min-h-0 flex-1", !flush && "p-4", bodyClassName)}>{children}</div>
    </section>
  );
}

/** One line of text and one action. No illustrations. */
export function EmptyState({
  icon: Icon,
  title,
  hint,
  action,
  className,
}: {
  icon?: PhosphorIcon;
  title: string;
  hint?: string;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col items-center px-6 py-12 text-center", className)}>
      {Icon && (
        <span className="mb-3 inline-flex size-10 items-center justify-center rounded-xl bg-muted text-muted-foreground">
          <Icon className="size-5" />
        </span>
      )}
      <p className="text-sm font-medium text-foreground">{title}</p>
      {hint && <p className="mt-1 max-w-xs text-xs text-muted-foreground">{hint}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
