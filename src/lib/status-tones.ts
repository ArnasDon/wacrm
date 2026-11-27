/**
 * One pill palette for every status badge (broadcasts, recipients,
 * templates). Soft tinted fill + strong text, tuned for light mode and
 * overridden for dark mode so labels stay readable on both.
 */
export const TONE = {
  neutral: "bg-zinc-100 text-zinc-700 border-zinc-200 dark:bg-white/5 dark:text-zinc-300 dark:border-white/10",
  info: "bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-500/10 dark:text-sky-300 dark:border-sky-500/20",
  warn: "bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/10 dark:text-status-warning dark:border-amber-500/20",
  good: "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/10 dark:text-status-good dark:border-emerald-500/20",
  bad: "bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-500/10 dark:text-rose-300 dark:border-rose-500/20",
  violet: "bg-violet-50 text-violet-700 border-violet-200 dark:bg-violet-500/10 dark:text-violet-300 dark:border-violet-500/20",
  orange: "bg-orange-50 text-orange-700 border-orange-200 dark:bg-orange-500/10 dark:text-orange-300 dark:border-orange-500/20",
} as const;
