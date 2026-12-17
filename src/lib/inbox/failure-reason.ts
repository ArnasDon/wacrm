import { statusErrorKey, type ErrorKey } from '@/lib/i18n/errors';
import type { Message } from '@/types';
import { isOutgoing } from './outgoing';

/** Meta's frequent delivery errors with a text of our own. */
const KNOWN = ['131026', '131047', '131049'] as const;
export type KnownFailure = (typeof KNOWN)[number];

export interface FailureReason {
  /** A key of `Inbox.bubble.reasons`. */
  known?: KnownFailure | 'notConfigured';
  /** What Meta said, to quote it when there is nothing better. */
  meta?: string;
  /** A key of `Ui.errors`: our server refused it. */
  error?: ErrorKey;
}

/** Names that `POST /api/whatsapp/send` gives to its refusals. */
const BY_CODE: Record<string, FailureReason> = {
  whatsapp_not_configured: { known: 'notConfigured' },
  not_found: { error: 'notFound' },
  bad_request: { error: 'invalid' },
};

/** Why a failed message did not arrive. Empty when nobody said. */
export function failureReason(message: Message): FailureReason {
  const own = isOutgoing(message) ? message : null;
  const said = own
    ? own.failureDetail?.replace(/^(Meta API error: )+/, '')
    : [message.error_title, message.error_details].filter(Boolean).join(': ');
  const code =
    message.error_code?.toString() ?? said?.match(/\b13\d{4}\b/)?.[0];
  const known = KNOWN.find((item) => item === code);
  if (known) return { known };
  const name = own?.failureCode;
  if (name === undefined || name === 'meta_error')
    return said ? { meta: said } : {};
  // Our server writes for whoever reads its log: say it by its name.
  if (typeof name === 'number') return { error: statusErrorKey(name) };
  return BY_CODE[name] ?? { error: 'server' };
}
