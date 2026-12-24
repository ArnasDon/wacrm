import { NextResponse, after } from 'next/server';

import { requireRole, toErrorResponse } from '@/lib/auth/account';
import {
  claimBroadcastDeliveryLock,
  getBroadcastById,
  listBroadcastRecipientsForResume,
  markBroadcastSending,
  releaseBroadcastDeliveryLock,
  transitionBroadcastRecipientStatus,
} from '@/lib/db/repositories/broadcast.repo';
import { getWhatsappConfig } from '@/lib/db/repositories/whatsapp.repo';
import {
  deliverMongoBroadcast,
  finalizeMongoBroadcastStatus,
  type MongoBroadcastPlan,
} from '@/lib/whatsapp/broadcast-mongo';
import {
  RESUME_MAX_PER_REQUEST,
  RESUME_MAX_SCAN_PAGES,
  RESUME_SCOPES,
  type ResumeScope,
} from '@/lib/whatsapp/broadcast-resume';
import { decrypt } from '@/lib/whatsapp/encryption';
import { isValidE164, sanitizePhoneForMeta } from '@/lib/whatsapp/phone-utils';
import { resolveAccountTemplateRow } from '@/lib/whatsapp/template-body';
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit';
import { getT } from '@/lib/i18n/translate';

const t = getT('Api');

export const maxDuration = 300;

function scopeStatuses(scope: ResumeScope): Array<'pending' | 'failed'> {
  if (scope === 'pending') return ['pending'];
  if (scope === 'failed') return ['failed'];
  return ['pending', 'failed'];
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  let claimedAccountId: string | null = null;
  let claimedId: string | null = null;

  try {
    const { accountId, userId } = await requireRole('agent');

    const limit = checkRateLimit(
      `broadcast-resume:${userId}`,
      RATE_LIMITS.broadcast,
    );
    if (!limit.success) return rateLimitResponse(limit);

    const { id } = await params;
    const body = await request.json().catch(() => ({}));
    const scope: ResumeScope = RESUME_SCOPES.includes(body?.scope)
      ? body.scope
      : 'pending';

    const claimed = await claimBroadcastDeliveryLock(accountId, id);
    if (!claimed) {
      return NextResponse.json(
        { error: t('broadcast.alreadyRunning') },
        { status: 409 },
      );
    }
    claimedAccountId = accountId;
    claimedId = id;

    const broadcast = await getBroadcastById(accountId, id);
    if (!broadcast) {
      await releaseBroadcastDeliveryLock(accountId, id);
      claimedId = null;
      return NextResponse.json({ error: 'Broadcast not found' }, { status: 404 });
    }

    const statuses = scopeStatuses(scope);
    const sendable: Array<{ id: string; phone: string; params: string[] }> = [];
    const unsendable: string[] = [];
    let inScopeCount = 0;
    let scanned = 0;

    for (
      let page = 0;
      page < RESUME_MAX_SCAN_PAGES && sendable.length < RESUME_MAX_PER_REQUEST;
      page++
    ) {
      const { total, rows } = await listBroadcastRecipientsForResume(
        accountId,
        id,
        statuses,
        page * RESUME_MAX_PER_REQUEST,
        RESUME_MAX_PER_REQUEST,
      );
      if (page === 0) inScopeCount = total;
      scanned += rows.length;

      for (const row of rows) {
        const sanitized = sanitizePhoneForMeta(row.contactPhone ?? '');
        if (isValidE164(sanitized)) {
          sendable.push({
            id: row.id,
            phone: sanitized,
            params: Array.isArray(row.template_params)
              ? row.template_params.filter((p): p is string => typeof p === 'string')
              : [],
          });
        } else {
          unsendable.push(row.id);
        }
      }

      if (rows.length < RESUME_MAX_PER_REQUEST) break;
    }

    for (const recipientId of unsendable) {
      await transitionBroadcastRecipientStatus(accountId, recipientId, 'failed', {
        errorMessage: 'No valid phone number on contact',
      });
    }

    const slice = sendable.slice(0, RESUME_MAX_PER_REQUEST);
    const unloaded = Math.max(0, inScopeCount - scanned);
    const remaining = sendable.length - slice.length + unloaded;

    if (slice.length === 0 && remaining === 0) {
      await releaseBroadcastDeliveryLock(accountId, id);
      claimedId = null;
      return NextResponse.json(
        {
          error:
            scope === 'failed'
              ? 'This broadcast has no failed recipients to retry'
              : 'This broadcast has no recipients left to send',
          code: 'nothing_to_resume',
        },
        { status: 400 },
      );
    }

    const config = await getWhatsappConfig(accountId);
    if (!config) {
      await releaseBroadcastDeliveryLock(accountId, id);
      claimedId = null;
      return NextResponse.json(
        {
          error: 'WhatsApp not configured. Please set up your WhatsApp integration first.',
          code: 'whatsapp_not_configured',
        },
        { status: 400 },
      );
    }

    const resolvedTemplate = await resolveAccountTemplateRow(
      accountId,
      broadcast.template_name,
      broadcast.template_language,
    );
    if (resolvedTemplate.malformed) {
      await releaseBroadcastDeliveryLock(accountId, id);
      claimedId = null;
      return NextResponse.json(
        {
          error:
            'Template row is malformed locally — run "Sync from Meta" in Settings to repair it before resuming.',
          code: 'template_malformed',
        },
        { status: 500 },
      );
    }

    const plan: MongoBroadcastPlan = {
      broadcastId: id,
      accountId,
      templateName: broadcast.template_name,
      templateLanguage: resolvedTemplate.language,
      phoneNumberId: config.phone_number_id,
      accessToken: decrypt(config.access_token),
      templateRow: resolvedTemplate.row,
      planned: slice.map((row) => ({
        recipientRowId: row.id,
        phone: row.phone,
        params: row.params,
      })),
    };

    await markBroadcastSending(accountId, id);
    claimedId = null;

    after(async () => {
      try {
        await deliverMongoBroadcast(plan);
      } catch (err) {
        console.error(
          '[broadcast-resume] delivery threw:',
          err instanceof Error ? err.message : err,
        );
        await finalizeMongoBroadcastStatus(accountId, id).catch(() => {});
      } finally {
        await releaseBroadcastDeliveryLock(accountId, id).catch(() => {});
      }
    });

    return NextResponse.json(
      {
        success: true,
        broadcast_id: id,
        scope,
        resuming: plan.planned.length,
        remaining,
        unsendable: unsendable.length,
      },
      { status: 202 },
    );
  } catch (error) {
    if (claimedId && claimedAccountId) {
      await releaseBroadcastDeliveryLock(claimedAccountId, claimedId).catch(() => {});
    }
    console.error('Error in broadcast resume POST:', error);
    return toErrorResponse(error);
  }
}
