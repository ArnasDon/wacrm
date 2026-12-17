// ============================================================
// One row per send, written before Meta is called (`send_requests`,
// migration 079). It answers two questions later: was this already asked
// for, and did it go out.
//
// With an idempotency key, asking again for the same thing returns the first
// answer. A send that is known not to have happened frees its key, so trying
// again with it does send.
// ============================================================

import { createHash } from 'node:crypto';

import { log } from '@/lib/observability/log';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { SendMessageError } from './send-message-error';

export interface StoredResponse {
  status: number;
  body: unknown;
}

export interface RequestIdentity {
  /** Keys of different operations do not collide. */
  scope: string;
  key?: string | null;
  /** What was asked for, so that a key is not reused for something else. */
  hash?: string | null;
}

export interface SendRequestRow {
  /** Also the id of the message or campaign it produces. */
  id: string;
  status: 'sending' | 'done' | 'unconfirmed';
  request_hash: string | null;
  whatsapp_message_id: string | null;
  response_status: number | null;
  response: unknown;
  /** Or when whoever is working on it last said so. */
  created_at: string;
}

const COLUMNS = 'id, status, request_hash, whatsapp_message_id, response_status, response, created_at';

/** Longer than any request to Meta: past this, whoever was sending is gone. */
const ABANDONED_MS = 90_000;
/** How long a repeat waits for the first one to end. */
const WAIT_MS = 10_000;
const POLL_MS = 250;

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The key of a request: the `Idempotency-Key` header or, from the inbox, the body. */
export function readIdempotencyKey(request: Request, fromBody?: unknown): string | null {
  const key = request.headers.get('idempotency-key') ?? fromBody ?? null;
  if (key === null) return null;
  if (typeof key !== 'string' || !/^[\x21-\x7e]{1,255}$/.test(key)) {
    throw new SendMessageError(
      'bad_request',
      'Idempotency-Key must be 1 to 255 visible ASCII characters',
      400
    );
  }
  return key;
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([name, item]) => [name, canonical(item)])
  );
}

/** The same content gives the same hash, whatever the order of its fields. */
export function hashRequest(body: Record<string, unknown>): string {
  const content = { ...body };
  delete content.idempotency_key;
  return createHash('sha256').update(JSON.stringify(canonical(content))).digest('hex');
}

async function findRequest(accountId: string, { scope, key, hash }: RequestIdentity) {
  const { data, error } = await supabaseAdmin()
    .from('send_requests')
    .select(COLUMNS)
    .eq('account_id', accountId)
    .eq('scope', scope)
    .eq('idempotency_key', key)
    .maybeSingle();
  if (error) throw unavailable(error);
  const row = data as SendRequestRow | null;
  if (row && row.request_hash !== (hash ?? null)) {
    throw new SendMessageError(
      'idempotency_key_reused',
      'This Idempotency-Key was already used for a different request',
      422
    );
  }
  return row;
}

function unavailable(error: unknown): SendMessageError {
  log.error('send.not_registered', { error });
  return new SendMessageError('internal', 'Nothing was sent. Try again in a moment.', 503);
}

export function unconfirmedError(): SendMessageError {
  return new SendMessageError(
    'send_unconfirmed',
    'WhatsApp did not confirm this message in time, and it may have been delivered. Check the chat before sending it again.',
    504
  );
}

/** The first answer, if this was already asked for and ended. */
export async function findReplay(
  accountId: string,
  identity: RequestIdentity
): Promise<StoredResponse | null> {
  if (!identity.key) return null;
  const row = await findRequest(accountId, identity);
  if (row?.status === 'unconfirmed') throw unconfirmedError();
  return row?.status === 'done' && row.response_status
    ? { status: row.response_status, body: row.response }
    : null;
}

export function inProgressError(): SendMessageError {
  return new SendMessageError(
    'idempotency_in_progress',
    'A request with this Idempotency-Key is still being processed',
    409
  );
}

export type ClaimedSend =
  | { state: 'new'; id: string; since: string }
  /** Someone asked first and it ended. */
  | { state: 'ended'; row: SendRequestRow }
  /** Someone asked first and died without saying how it ended. */
  | { state: 'abandoned'; row: SendRequestRow };

/** Call it when only the send itself is left to do. */
export async function claimSend(accountId: string, identity: RequestIdentity): Promise<ClaimedSend> {
  const deadline = Date.now() + WAIT_MS;
  for (;;) {
    const { data, error } = await supabaseAdmin()
      .from('send_requests')
      .insert({
        account_id: accountId,
        scope: identity.scope,
        idempotency_key: identity.key ?? null,
        request_hash: identity.hash ?? null,
      })
      .select('id, created_at')
      .single();
    if (!error) return { state: 'new', id: data.id as string, since: data.created_at as string };
    if (error.code !== '23505') throw unavailable(error);

    // Wait for the first one. If it frees its key, take it.
    for (;;) {
      const row = await findRequest(accountId, identity);
      if (!row) break;
      if (row.status !== 'sending') return { state: 'ended', row };
      if (Date.now() - Date.parse(row.created_at) > ABANDONED_MS) return { state: 'abandoned', row };
      if (Date.now() > deadline) throw inProgressError();
      await pause(POLL_MS);
    }
  }
}

/** Who is working on a request: whoever left its last date. */
export interface SendHold {
  id: string;
  since: string;
}

/**
 * Says that the request is still being worked on, or takes an abandoned one.
 * Null when someone else has done so since.
 */
export async function holdSend({ id, since }: SendHold): Promise<SendHold | null> {
  const { data, error } = await supabaseAdmin()
    .from('send_requests')
    .update({ created_at: new Date().toISOString() })
    .eq('id', id)
    .eq('created_at', since)
    .eq('status', 'sending')
    .select('created_at')
    .maybeSingle();
  if (error) throw unavailable(error);
  return data ? { id, since: data.created_at as string } : null;
}

/** Writes down how it ended. A failure here is logged: the send already happened. */
export async function finishSend(
  id: string,
  outcome: { status: 'done' | 'unconfirmed'; whatsappMessageId?: string; response?: StoredResponse }
): Promise<void> {
  for (let left = 3; ; left--) {
    const { error } = await supabaseAdmin()
      .from('send_requests')
      .update({
        status: outcome.status,
        whatsapp_message_id: outcome.whatsappMessageId ?? null,
        response_status: outcome.response?.status ?? null,
        response: outcome.response?.body ?? null,
        finished_at: new Date().toISOString(),
      })
      .eq('id', id);
    if (!error) return;
    if (left === 1) {
      log.error('send.outcome_not_saved', { requestId: id, error });
      return;
    }
    await pause(200);
  }
}

/** Nothing was sent: the same key can be used again. With `since`, only if still held. */
export async function releaseSend(id: string, since?: string): Promise<void> {
  const row = supabaseAdmin().from('send_requests').delete().eq('id', id);
  const { error } = await (since ? row.eq('created_at', since) : row);
  if (error) log.error('send.not_released', { requestId: id, error });
}
