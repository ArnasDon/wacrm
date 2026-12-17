import type { Message } from '@/types';

const WINDOW_MS = 24 * 60 * 60_000;
/** From here on it is worth a warning. */
const SOON_MS = 4 * 60 * 60_000;

export type SessionWindow =
  | { state: 'unknown' | 'never' | 'expired' }
  | { state: 'open'; soon: boolean; hours: number; minutes: number };

/**
 * How long WhatsApp still lets us write freely: 24 hours from the customer's
 * last message. Whole hours while there is time, minutes in the last one.
 */
export function sessionWindow(
  messages: Message[],
  lastCustomerAt: string | null,
  now: number
): SessionWindow {
  if (!messages.length) return { state: 'unknown' };
  const last =
    messages.findLast((message) => message.sender_type === 'customer')
      ?.created_at ?? lastCustomerAt;
  if (!last) return { state: 'never' };
  const left = Date.parse(last) + WINDOW_MS - now;
  if (left <= 0) return { state: 'expired' };
  return {
    state: 'open',
    soon: left < SOON_MS,
    hours: Math.floor(left / 3_600_000),
    minutes: Math.max(1, Math.floor(left / 60_000)),
  };
}
