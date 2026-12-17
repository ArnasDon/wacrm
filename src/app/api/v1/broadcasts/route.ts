// ============================================================
// POST /api/v1/broadcasts — launch a template broadcast
// (scope: broadcasts:send).
//
// Body:
//   {
//     "name": "July promo",                 // optional label
//     "template_name": "promo_july",        // required, approved template
//     "template_language": "en_US",         // optional (default en_US)
//     "recipients": [                        // required, 1..1000
//       { "to": "+14155550123", "params": ["Jane"] },
//       { "to": "+14155550124" }
//     ]
//   }
//
// Header `Idempotency-Key` (optional): repeating the request with the same key
// returns the first response and creates nothing.
//
// The campaign is stored and queued before answering; the server sends it
// and takes it up again after a restart. Poll `GET /api/v1/broadcasts/{id}`.
//
// Response (202):
//   { "data": { "broadcast_id", "status": "sending",
//               "total_recipients", "accepted", "rejected" } }
// ============================================================

import { after } from 'next/server';

import { requireApiKey } from '@/lib/auth/api-context';
import { ok, fail, toApiErrorResponse } from '@/lib/api/v1/respond';
import { readJsonObject } from '@/lib/api/v1/request';
import { resolveAuditUserId, ContactError } from '@/lib/api/v1/contacts';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { BroadcastError, createBroadcast, driveCampaign } from '@/lib/whatsapp/broadcast-core';
import { SendMessageError } from '@/lib/whatsapp/send-message-error';
import {
  claimSend,
  findReplay,
  finishSend,
  hashRequest,
  readIdempotencyKey,
  releaseSend,
  type StoredResponse,
} from '@/lib/whatsapp/send-message-request';

/** The answer given the first time, marked as a repeat. */
function replayed({ status, body }: StoredResponse) {
  const response = ok(body, status);
  response.headers.set('Idempotent-Replayed', 'true');
  return response;
}

const accepted = (created: { broadcastId: string; accepted: number; rejected: number }) => ({
  status: 202,
  body: {
    broadcast_id: created.broadcastId,
    status: 'sending',
    total_recipients: created.accepted,
    accepted: created.accepted,
    rejected: created.rejected,
  },
});

/** The campaign an interrupted request got to launch, if it did. */
async function launchedBefore(accountId: string, id: string): Promise<StoredResponse | null> {
  const { data, error } = await supabaseAdmin()
    .from('broadcasts')
    .select('total_recipients, pause_reason, audience_filter')
    .eq('id', id)
    .eq('account_id', accountId)
    .maybeSingle();
  if (error) throw error;
  if (data && data.pause_reason !== 'creating') {
    return accepted({
      broadcastId: id,
      accepted: data.total_recipients,
      rejected: data.audience_filter?.rejected ?? 0,
    });
  }
  // Its list was left halfway and nobody has been messaged: start over.
  if (data) await supabaseAdmin().from('broadcasts').delete().eq('id', id).eq('pause_reason', 'creating');
  return null;
}

export async function POST(request: Request) {
  try {
    const ctx = await requireApiKey(request, 'broadcasts:send');

    const body = await readJsonObject(request);

    const templateName =
      typeof body.template_name === 'string' ? body.template_name : '';
    const recipients = Array.isArray(body.recipients) ? body.recipients : [];

    const key = readIdempotencyKey(request);
    const identity = { scope: 'api.broadcast', key, hash: key && hashRequest(body) };
    const claim = key ? await claimSend(ctx.accountId, identity) : null;
    if (claim?.state === 'ended') {
      const earlier = await findReplay(ctx.accountId, identity);
      if (earlier) return replayed(earlier);
    }
    const requestId = claim ? (claim.state === 'new' ? claim.id : claim.row.id) : undefined;
    if (requestId && claim?.state === 'abandoned') {
      const earlier = await launchedBefore(ctx.accountId, requestId);
      if (earlier) {
        await finishSend(requestId, { status: 'done', response: earlier });
        return replayed(earlier);
      }
    }

    let answer: StoredResponse;
    let broadcastId: string;
    try {
      const auditUserId = await resolveAuditUserId(ctx.supabase, ctx.accountId);
      const created = await createBroadcast(ctx.supabase, ctx.accountId, auditUserId, {
        id: requestId,
        name: typeof body.name === 'string' ? body.name : null,
        templateName,
        templateLanguage:
          typeof body.template_language === 'string' ? body.template_language : null,
        recipients: recipients.map((r) => ({
          to: typeof r?.to === 'string' ? r.to : '',
          params: Array.isArray(r?.params) ? r.params : undefined,
        })),
      });
      broadcastId = created.broadcastId;
      answer = accepted(created);
    } catch (error) {
      // Nothing was launched: the same key can be used to try again.
      if (requestId) await releaseSend(requestId);
      throw error;
    }
    if (requestId) await finishSend(requestId, { status: 'done', response: answer });
    after(() => driveCampaign(ctx.accountId, broadcastId));
    return ok(answer.body, answer.status);
  } catch (err) {
    if (err instanceof BroadcastError || err instanceof SendMessageError) {
      return fail(err.code, err.message, err.status);
    }
    if (err instanceof ContactError) {
      return fail(
        err.status === 400 ? 'bad_request' : 'internal',
        err.message,
        err.status
      );
    }
    return toApiErrorResponse(err);
  }
}
