// ============================================================
// Outbound webhook delivery.
//
// `dispatchWebhookEvent` finds the account's active endpoints
// subscribed to an event, signs one JSON payload, and POSTs it to
// each in parallel. It is best-effort and never throws — callers fire
// it from the inbound webhook's `after()` block, where a failed
// delivery must not affect the 200 OK returned to Meta.
//
// Delivery semantics (documented in docs/public-api.md):
//   - By default, at most once: a single attempt with a short timeout.
//     Each consecutive failure bumps `failure_count`; once it crosses
//     MAX_CONSECUTIVE_FAILURES the endpoint is auto-disabled
//     (`is_active = false`) so a dead sink stops being hit. A success
//     resets the counter and stamps `last_delivery_at`.
//   - With `queued` (accounts on the job queue), each endpoint gets its
//     own job: the same `id` is retried for about nine hours, and the
//     endpoint is disabled only after a full day of failures, once its
//     admins have been told (migration 078).
// ============================================================

import { randomUUID } from 'node:crypto';

import type { SupabaseClient } from '@supabase/supabase-js';

import { enqueueMany, registerHandler } from '@/lib/jobs';
import { log } from '@/lib/observability/log';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { decrypt } from '@/lib/whatsapp/encryption';
import { buildSignatureHeader } from '@/lib/webhooks/sign';
import { pinnedFetch } from '@/lib/webhooks/pinned-fetch';
import { isDeliverableUrl } from '@/lib/webhooks/ssrf';
import type { WebhookEvent } from '@/lib/webhooks/events';

/** Per-endpoint HTTP timeout. Kept short — this runs in `after()`. */
const DELIVERY_TIMEOUT_MS = 5000;

/** Auto-disable an endpoint after this many consecutive failures. */
export const MAX_CONSECUTIVE_FAILURES = 15;

/** Kind of the job that delivers one event to one endpoint. */
export const DELIVERY_JOB = 'webhook.deliver';

const MINUTE = 60_000;
const RETRY_AFTER_MS = [MINUTE / 2, 2 * MINUTE, 10 * MINUTE, 30 * MINUTE, 120 * MINUTE, 360 * MINUTE];

interface EndpointRow {
  id: string;
  url: string;
  secret: string;
}

/**
 * Deliver `event` (+ `data`) to every active endpoint of `accountId`
 * subscribed to it.
 *
 * Never throws, except with `queued`: there it only writes the deliveries
 * down, and the caller has to know if that failed. `queued.key` names the
 * occurrence, so repeating the call does not repeat the delivery.
 */
export async function dispatchWebhookEvent(
  db: SupabaseClient,
  accountId: string,
  event: WebhookEvent,
  data: unknown,
  queued?: { key: string }
): Promise<void> {
  try {
    const { data: rows, error } = await db
      .from('webhook_endpoints')
      .select('id, url, secret')
      .eq('account_id', accountId)
      .eq('is_active', true)
      .contains('events', [event]);

    if (error && queued) throw error;
    if (error || !rows || rows.length === 0) return;

    // Sign the exact bytes we send so a receiver can recompute the
    // HMAC over the raw request body. `id` is a per-delivery uuid the
    // receiver can dedupe on (deliveries may repeat / arrive out of order).
    const payload = JSON.stringify({
      id: randomUUID(),
      event,
      occurred_at: new Date().toISOString(),
      account_id: accountId,
      data,
    });

    if (queued) {
      await enqueueMany(
        (rows as EndpointRow[]).map((row) => ({
          kind: DELIVERY_JOB,
          accountId,
          payload: { endpointId: row.id, event, payload } satisfies QueuedDelivery,
          dedupeKey: `${event}:${queued.key}:${row.id}`,
        }))
      );
      return;
    }

    await Promise.allSettled(
      (rows as EndpointRow[]).map(async (row) => {
        const error = await post(row, event, payload);
        if (error) {
          log.warn('webhook.delivery_failed', { accountId, endpoint: row.id, error });
          return recordFailure(db, row);
        }
        // Success: clear the failure streak.
        await db
          .from('webhook_endpoints')
          .update({ failure_count: 0, last_delivery_at: new Date().toISOString() })
          .eq('id', row.id);
      })
    );
  } catch (err) {
    if (queued) throw err;
    // Never let a delivery problem bubble into the webhook response.
    log.error('webhook.dispatch_failed', { accountId, code: event, error: err });
  }
}

interface QueuedDelivery {
  endpointId: string;
  event: WebhookEvent;
  payload: string;
}

registerHandler<QueuedDelivery>(
  DELIVERY_JOB,
  async ({ endpointId, event, payload }, job) => {
    const db = supabaseAdmin();
    const { data: row, error: readError } = await db
      .from('webhook_endpoints')
      .select('id, url, secret')
      .eq('id', endpointId)
      .eq('account_id', job.accountId)
      .eq('is_active', true)
      .maybeSingle();
    if (readError) throw readError;
    // Removed or turned off since: nobody expects it any more.
    if (!row) return;

    const failure = await post(row as EndpointRow, event, payload);
    const { data: result, error } = await db.rpc('record_webhook_result', {
      p_account: job.accountId,
      p_endpoint: endpointId,
      p_ok: !failure,
      p_max_failures: MAX_CONSECUTIVE_FAILURES,
    });
    if (error) log.error('webhook.result_not_saved', { endpoint: endpointId, error });
    if (result === 'disabled' || result === 'warned') {
      log.warn('webhook.endpoint_failing', { endpoint: endpointId, code: result });
    }
    if (failure) throw failure;
  },
  { maxAttempts: RETRY_AFTER_MS.length + 1, backoffMs: RETRY_AFTER_MS, concurrency: 8, perAccount: 3, timeoutMs: MINUTE }
);

/** One attempt. Returns why it failed, or null. */
async function post(row: EndpointRow, event: WebhookEvent, payload: string): Promise<Error | null> {
  // SSRF guard: refuse to POST to a host that resolves to a private /
  // loopback / link-local address. Counts as a failure so a
  // misconfigured internal URL surfaces and eventually auto-disables.
  if (!(await isDeliverableUrl(row.url))) return new Error('non-public delivery target');

  let secret: string;
  try {
    secret = decrypt(row.secret);
  } catch {
    // A row whose secret can't be decrypted can never produce a valid
    // signature — count it as a failure so it eventually auto-disables.
    return new Error('secret could not be decrypted');
  }

  try {
    const res = await pinnedFetch(row.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Wacrm-Event': event,
        'X-Wacrm-Webhook-Id': row.id,
        // Signed at the moment of sending: receivers reject an old `t`.
        'X-Wacrm-Signature': buildSignatureHeader(payload, secret, Math.floor(Date.now() / 1000)),
      },
      body: payload,
      // Redirects are not followed: a 3xx is a misconfiguration and
      // counts as a failure.
      signal: AbortSignal.timeout(DELIVERY_TIMEOUT_MS),
    });
    return res.ok ? null : new Error(`endpoint responded ${res.status}`);
  } catch (err) {
    return err instanceof Error ? err : new Error(String(err));
  }
}

async function recordFailure(db: SupabaseClient, row: EndpointRow): Promise<void> {
  // Atomic increment (+ auto-disable at the threshold) via a SQL
  // function — a read-modify-write here would lose increments when two
  // deliveries to the same endpoint run concurrently (e.g.
  // conversation.created + message.received for one inbound message),
  // so a dead endpoint might never reach the disable threshold.
  const { error } = await db.rpc('record_webhook_failure', {
    endpoint_id: row.id,
    max_failures: MAX_CONSECUTIVE_FAILURES,
  });
  if (error) {
    log.error('webhook.failure_not_saved', { endpoint: row.id, error });
  }
}
