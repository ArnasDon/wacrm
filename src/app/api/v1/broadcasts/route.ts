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
import { BroadcastError, createBroadcast, driveCampaign } from '@/lib/whatsapp/broadcast-core';
import { launchOnce } from '@/lib/whatsapp/campaign-request';
import { SendMessageError } from '@/lib/whatsapp/send-message-error';
import { hashRequest, readIdempotencyKey } from '@/lib/whatsapp/send-message-request';

export async function POST(request: Request) {
  try {
    const ctx = await requireApiKey(request, 'broadcasts:send');

    const body = await readJsonObject(request);

    const templateName =
      typeof body.template_name === 'string' ? body.template_name : '';
    const recipients = Array.isArray(body.recipients) ? body.recipients : [];

    const key = readIdempotencyKey(request);
    const { answer, repeated } = await launchOnce(
      ctx.accountId,
      { scope: 'api.broadcast', key, hash: key && hashRequest(body) },
      async (claim) => {
        const auditUserId = await resolveAuditUserId(ctx.supabase, ctx.accountId);
        return createBroadcast(ctx.supabase, ctx.accountId, auditUserId, {
          ...claim,
          name: typeof body.name === 'string' ? body.name : null,
          templateName,
          templateLanguage:
            typeof body.template_language === 'string' ? body.template_language : null,
          recipients: recipients.map((r) => ({
            to: typeof r?.to === 'string' ? r.to : '',
            params: Array.isArray(r?.params) ? r.params : undefined,
          })),
        });
      }
    );
    const response = ok(answer, 202);
    if (repeated) response.headers.set('Idempotent-Replayed', 'true');
    else after(() => driveCampaign(ctx.accountId, answer.broadcast_id));
    return response;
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
