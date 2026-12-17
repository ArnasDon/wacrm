import type { SupabaseClient } from '@supabase/supabase-js';
import type { Message } from '@/types';

/** Body of `POST /api/whatsapp/send`, kept to send the same thing again. */
export type SendRequest = { conversation_id: string } & Record<string, unknown>;

/**
 * - `offline`      it never left this device.
 * - `rejected`     the server or Meta refused it.
 * - `no_answer`    the connection broke: it may be stored already.
 * - `unconfirmed`  the server does not know whether Meta delivered it.
 */
export type SendFailure = 'offline' | 'rejected' | 'no_answer' | 'unconfirmed';

/** A message written here that the database has not confirmed yet. */
export interface OutgoingMessage extends Message {
  request?: SendRequest;
  /** Uploaded file, to remove it if the message is discarded. */
  mediaPath?: string;
  /** Newest stored message when it was sent, on the server's clock. */
  after?: string | null;
  attemptedAt?: number;
  failure?: SendFailure;
  failureDetail?: string;
  /** What the server calls it, or the HTTP status when it gives no name. */
  failureCode?: string | number;
}

export const isOutgoing = (message: Message): message is OutgoingMessage =>
  message.id.startsWith('temp-');

export const isUnsent = (message: Message): message is OutgoingMessage =>
  isOutgoing(message) && message.status !== 'sent';

type SendResult =
  | { ok: true; id?: string; createdAt?: string }
  | { ok: false; failure: SendFailure; detail?: string; code?: string | number };

/** Refusals with a sentence of their own; the rest go by their status. */
const NAMED = ['whatsapp_not_configured', 'not_found', 'bad_request', 'meta_error'];
export const refusalCode = (
  status: number,
  payload: { code?: unknown } | null
): string | number =>
  typeof payload?.code === 'string' && NAMED.includes(payload.code)
    ? payload.code
    : status;

export async function postMessage(request: SendRequest): Promise<SendResult> {
  if (!navigator.onLine) return { ok: false, failure: 'offline' };
  let response: Response;
  try {
    response = await fetch('/api/whatsapp/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
    });
  } catch {
    return { ok: false, failure: 'no_answer' };
  }
  const payload = await response.json().catch(() => null);
  if (response.ok)
    return {
      ok: true,
      id: typeof payload?.message_id === 'string' ? payload.message_id : undefined,
      createdAt:
        typeof payload?.created_at === 'string' ? payload.created_at : undefined,
    };
  const detail = typeof payload?.error === 'string' ? payload.error : undefined;
  // Meta's own refusals arrive as 502 with a reason. Any other 5xx may come
  // after Meta accepted the message.
  const refused = response.status < 500 || (response.status === 502 && detail);
  return {
    ok: false,
    failure: refused ? 'rejected' : 'unconfirmed',
    detail,
    code: refusalCode(response.status, payload),
  };
}

/**
 * Time for a request whose answer was lost to finish on the server: longer
 * than the server waits for Meta.
 */
export const SETTLE_MS = 20_000;

/**
 * The stored copy of a message whose answer never arrived, so that trying
 * again does not send it twice. Throws when it cannot be checked.
 */
export async function findStored(
  client: SupabaseClient,
  message: OutgoingMessage
): Promise<Message | null> {
  const wait = (message.attemptedAt ?? 0) + SETTLE_MS - Date.now();
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
  let query = client
    .from('messages')
    .select('*')
    .eq('conversation_id', message.conversation_id)
    .eq('sender_type', 'agent')
    .eq('content_type', message.content_type);
  query = message.media_url
    ? query.eq('media_url', message.media_url)
    : query.eq('content_text', message.content_text ?? '');
  if (message.after) query = query.gt('created_at', message.after);
  const { data, error } = await query
    .order('created_at', { ascending: false })
    .limit(1);
  if (error) throw error;
  return (data?.[0] as Message | undefined) ?? null;
}
