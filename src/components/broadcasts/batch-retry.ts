/**
 * Retry policy for one batch of a broadcast fan-out.
 *
 * A batch is replayed only when the route is known to have stopped before
 * calling Meta: the rate limiter (429), the session and role guard
 * (401/403), or a response the route itself marks as `retryable`. Any
 * other failure may have sent part of the batch, and those recipients are
 * recorded as failed rather than risk messaging a customer twice.
 */

/** Attempts per batch, including the first. */
export const BATCH_SEND_ATTEMPTS = 4;

const TRANSIENT_RETRY_MS = 3_000;

/** Fallback wait when a 429 arrives without a usable Retry-After. */
const DEFAULT_RATE_LIMIT_MS = 5_000;

/** Never sleep longer than this on one retry, whatever the header says. */
const MAX_RETRY_MS = 120_000;

/** How long to wait before replaying a batch, or null if it must not be. */
export function batchRetryDelayMs(
  status: number,
  retryAfter: string | null,
  retryable = false,
): number | null {
  if (status === 429) {
    const seconds = Number(retryAfter);
    if (!Number.isFinite(seconds) || seconds <= 0) return DEFAULT_RATE_LIMIT_MS;
    return Math.min(seconds * 1_000, MAX_RETRY_MS);
  }
  if (status === 401 || status === 403 || retryable) return TRANSIENT_RETRY_MS;
  return null;
}
