import { resolveFallbackPolicy } from './fallback';

const MS_PER_HOUR = 1000 * 60 * 60;

export interface RunTimeoutCheck {
  timedOut: boolean;
  ageHours: number;
  policyHours: number;
}

export function checkRunTimeout(
  lastAdvancedAt: string,
  fallbackPolicy: unknown,
  now: Date,
): RunTimeoutCheck {
  const policyHours = resolveFallbackPolicy(fallbackPolicy).on_timeout_hours;
  const lastAdvancedMs = new Date(lastAdvancedAt).getTime();
  const ageHours = Number.isFinite(lastAdvancedMs)
    ? (now.getTime() - lastAdvancedMs) / MS_PER_HOUR
    : 0;
  return { timedOut: ageHours >= policyHours, ageHours, policyHours };
}
