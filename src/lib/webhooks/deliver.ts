import { randomUUID } from 'node:crypto';

import { decrypt } from '@/lib/whatsapp/encryption';
import {
  listActiveWebhookEndpointsForEvent,
  recordWebhookFailure,
  recordWebhookSuccess,
} from '@/lib/db/repositories/platform.repo';
import { buildSignatureHeader } from '@/lib/webhooks/sign';
import { isDeliverableUrl } from '@/lib/webhooks/ssrf';
import { pinnedFetch } from '@/lib/webhooks/pinned-fetch';
import type { WebhookEvent } from '@/lib/webhooks/events';

export const DELIVERY_TIMEOUT_MS = 5000;
export const MAX_CONSECUTIVE_FAILURES = 15;

interface EndpointRow {
  id: string;
  url: string;
  secret: string;
}

export async function dispatchAccountWebhookEvent(
  accountId: string,
  event: WebhookEvent,
  data: unknown,
): Promise<void> {
  try {
    const rows = await listActiveWebhookEndpointsForEvent(accountId, event);
    if (rows.length === 0) return;

    const payload = JSON.stringify({
      id: randomUUID(),
      event,
      occurred_at: new Date().toISOString(),
      account_id: accountId,
      data,
    });
    const tsSeconds = Math.floor(Date.now() / 1000);

    await Promise.allSettled(
      rows.map((row) => deliverOneMongo(accountId, row, event, payload, tsSeconds)),
    );
  } catch (err) {
    console.error('[webhooks] dispatch failed:', err);
  }
}

async function deliverOneMongo(
  accountId: string,
  row: EndpointRow,
  event: WebhookEvent,
  payload: string,
  tsSeconds: number,
): Promise<void> {
  if (!(await isDeliverableUrl(row.url))) {
    console.warn('[webhooks] refusing non-public delivery target for', row.id);
    await recordWebhookFailure(accountId, row.id, MAX_CONSECUTIVE_FAILURES);
    return;
  }

  let secret: string;
  try {
    secret = decrypt(row.secret);
  } catch (err) {
    console.error('[webhooks] secret decrypt failed for', row.id, err);
    await recordWebhookFailure(accountId, row.id, MAX_CONSECUTIVE_FAILURES);
    return;
  }

  try {
    const res = await pinnedFetch(row.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Wacrm-Event': event,
        'X-Wacrm-Webhook-Id': row.id,
        'X-Wacrm-Signature': buildSignatureHeader(payload, secret, tsSeconds),
      },
      body: payload,
      redirect: 'manual',
      signal: AbortSignal.timeout(DELIVERY_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`endpoint responded ${res.status}`);
    await recordWebhookSuccess(accountId, row.id);
  } catch (err) {
    console.warn(
      `[webhooks] delivery to ${row.id} failed:`,
      err instanceof Error ? err.message : err,
    );
    await recordWebhookFailure(accountId, row.id, MAX_CONSECUTIVE_FAILURES);
  }
}
