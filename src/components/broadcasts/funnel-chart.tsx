export interface FunnelStep {
  label: string;
  value: number;
  /** Fill of the bar; a token so it holds in both modes. */
  color: string;
}

/** Bar width: proportional to the largest step, and none for a zero. */
export function funnelWidth(value: number, max: number): number {
  if (value <= 0 || max <= 0) return 0;
  return Math.max(2, Math.round((value / max) * 100));
}

/**
 * Pure-CSS funnel: one bar per step, relative to the largest. The figures
 * sit beside the bar, never over it, so they read the same on any fill.
 */
export function FunnelChart({ title, steps }: { title: string; steps: FunnelStep[] }) {
  const max = Math.max(...steps.map((s) => s.value), 1);
  const sent = steps[0]?.value ?? 0;
  return (
    <section aria-label={title} className="rounded-xl border border-border bg-card p-4">
      <h2 className="mb-4 text-sm font-medium text-foreground">{title}</h2>
      <ul className="space-y-2">
        {steps.map((step) => {
          const pctOfSent = sent > 0 ? Math.round((step.value / sent) * 100) : 0;
          return (
            <li key={step.label} className="flex items-center gap-3">
              <span className="w-20 shrink-0 text-xs text-muted-foreground sm:w-24">{step.label}</span>
              <div className="h-3 min-w-0 flex-1 rounded-full bg-muted" aria-hidden>
                <div
                  data-testid="funnel-bar"
                  className={`h-3 rounded-full ${step.color} transition-[width] duration-500`}
                  style={{ width: `${funnelWidth(step.value, max)}%` }}
                />
              </div>
              <span className="w-24 shrink-0 text-right text-xs font-medium tabular-nums text-foreground">
                {step.value.toLocaleString()}
                <span className="ml-1 font-normal text-muted-foreground">({pctOfSent}%)</span>
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
