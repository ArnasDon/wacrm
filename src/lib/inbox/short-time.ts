const STEPS: [Intl.RelativeTimeFormatUnit & ("minute" | "hour" | "day" | "month" | "year"), number][] = [
  ["year", 365 * 24 * 60],
  ["month", 30 * 24 * 60],
  ["day", 24 * 60],
  ["hour", 60],
  ["minute", 1],
];

/** Compact age for narrow rows: "2 h", "5 d". The unit follows the locale. */
export function shortTimeAgo(date: Date, locale: string, now = Date.now()): string {
  const minutes = Math.max(0, Math.floor((now - date.getTime()) / 60_000));
  const [unit, size] = STEPS.find(([, step]) => minutes >= step) ?? ["minute", 1];
  return new Intl.NumberFormat(locale, { style: "unit", unit, unitDisplay: unit === "month" || unit === "year" ? "short" : "narrow" })
    .format(Math.floor(minutes / size));
}
