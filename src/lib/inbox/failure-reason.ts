import type { Message } from '@/types';
import { isOutgoing } from './outgoing';

/** Meta's frequent delivery errors with a text of our own. */
const KNOWN = ['131026', '131047', '131049'] as const;
export type KnownFailure = (typeof KNOWN)[number];

export interface FailureReason {
  /** A key of `Inbox.bubble.reasons`. */
  known?: KnownFailure;
  /** What Meta or the server said, when there is nothing better. */
  text?: string;
}

/** Why a failed message did not arrive. Empty when nobody said. */
export function failureReason(message: Message): FailureReason {
  const said = isOutgoing(message)
    ? message.failureDetail
    : [message.error_title, message.error_details].filter(Boolean).join(': ');
  const code =
    message.error_code?.toString() ?? said?.match(/\b13\d{4}\b/)?.[0];
  const known = KNOWN.find((item) => item === code);
  return known ? { known } : said ? { text: said } : {};
}
