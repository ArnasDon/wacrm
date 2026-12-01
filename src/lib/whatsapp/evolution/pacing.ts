// AG LABS: pacing rules for the Evolution broadcast queue (issue #10).
// Pure functions, safe to import from client components.

export interface BroadcastPacing {
  minDelayS: number;
  maxDelayS: number;
  dailyLimit: number;
}

export const DEFAULT_PACING: BroadcastPacing = {
  minDelayS: 8,
  maxDelayS: 20,
  dailyLimit: 200,
};

/** How long to wait before checking again once the daily cap is hit. */
export const DAILY_LIMIT_RETRY_MS = 30 * 60 * 1000;
export const DAY_MS = 24 * 60 * 60 * 1000;

export function pacingFromConfig(config: Record<string, unknown> | null): BroadcastPacing {
  const num = (v: unknown, fallback: number) =>
    typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : fallback;
  const minDelayS = num(config?.aglabs_broadcast_min_delay_s, DEFAULT_PACING.minDelayS);
  return {
    minDelayS,
    maxDelayS: Math.max(minDelayS, num(config?.aglabs_broadcast_max_delay_s, DEFAULT_PACING.maxDelayS)),
    dailyLimit: num(config?.aglabs_broadcast_daily_limit, DEFAULT_PACING.dailyLimit),
  };
}

/** Random pause between two messages, in ms. */
export function nextDelayMs(pacing: BroadcastPacing, random: () => number = Math.random): number {
  const span = pacing.maxDelayS - pacing.minDelayS;
  return Math.round((pacing.minDelayS + random() * span) * 1000);
}

/** Rough time a queue of `count` messages takes, ignoring the daily cap. */
export function estimateQueueMinutes(count: number, pacing: BroadcastPacing = DEFAULT_PACING): number {
  const avgS = (pacing.minDelayS + pacing.maxDelayS) / 2;
  return Math.ceil((Math.max(0, count - 1) * avgS) / 60);
}
