import { statusErrorKey, type ErrorKey } from '@/lib/i18n/errors';
import type { Message } from '@/types';
import { isOutgoing } from './outgoing';

/** Meta's frequent delivery errors with a text of our own. */
const KNOWN = ['131026', '131047', '131049'] as const;
export type KnownFailure = (typeof KNOWN)[number];

export interface FailureReason {
  /** A key of `Inbox.bubble.reasons`. */
  known?: KnownFailure | 'notConfigured' | 'invalidPhone';
  /** What Meta said, to quote it when there is nothing better. */
  meta?: string;
  /** A key of `Ui.errors`: our server refused it. */
  error?: ErrorKey;
}

/** What Meta said: by its code if we have words for it, quoted if not. */
function fromMeta(said: string | undefined, code?: string): FailureReason {
  const text = said?.replace(/^(Meta API error: )+/, '');
  const named = code ?? text?.match(/\b13\d{4}\b/)?.[0];
  const known = KNOWN.find((item) => item === named);
  return known ? { known } : text ? { meta: text } : {};
}

/** Names that `POST /api/whatsapp/send` gives to its refusals. */
const BY_CODE: Record<string, FailureReason> = {
  whatsapp_not_configured: { known: 'notConfigured' },
  not_found: { error: 'notFound' },
  bad_request: { error: 'invalid' },
};

/**
 * Why that route did not send. Our server writes for whoever reads its log:
 * on screen it goes by its code, or by the HTTP status when it gives none.
 */
export function sendRefusal(code: string | number, said?: string): FailureReason {
  if (code === 'meta_error') return fromMeta(said);
  if (typeof code === 'number') return { error: statusErrorKey(code) };
  return BY_CODE[code] ?? { error: 'server' };
}

/** Why a failed message did not arrive. Empty when nobody said. */
export function failureReason(message: Message): FailureReason {
  if (isOutgoing(message) && message.failureCode !== undefined)
    return sendRefusal(message.failureCode, message.failureDetail);
  const said = isOutgoing(message)
    ? message.failureDetail
    : [message.error_title, message.error_details].filter(Boolean).join(': ');
  return fromMeta(said, message.error_code?.toString());
}

/** Our own sentences among those a broadcast stores per recipient. */
const OWN: [RegExp, FailureReason][] = [
  [/^Invalid phone number format/, { known: 'invalidPhone' }],
  [/^WhatsApp not configured/, { known: 'notConfigured' }],
  [/^(Failed to fetch|Load failed|NetworkError)/, { error: 'network' }],
  [/^(Too many requests|Rate limit)/, { error: 'tooMany' }],
  [
    /^(Unknown error|Failed to process broadcast|Broadcast API request failed|Could not read|Template row is malformed)/,
    { error: 'server' },
  ],
];

/** Why a recipient of a broadcast did not get it: only the text was stored. */
export function recipientFailure(said: string | null | undefined): FailureReason {
  if (!said) return {};
  return OWN.find(([pattern]) => pattern.test(said))?.[1] ?? fromMeta(said);
}
