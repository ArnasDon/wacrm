import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { sendTemplateMessage } from '@/lib/whatsapp/meta-api';
import { decrypt } from '@/lib/whatsapp/encryption';
import type { SendTimeParams } from '@/lib/whatsapp/template-send-builder';
import { sendWithPhoneVariants } from '@/lib/whatsapp/send-message-common';
import { loadTemplateRow, TemplateMalformedError } from '@/lib/whatsapp/template-row';
import type { MessageTemplate } from '@/types';
import {
  sanitizePhoneForMeta,
  isValidE164,
} from '@/lib/whatsapp/phone-utils';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import { withRoute } from '@/lib/auth/guard';
import { describeError, maskPhones } from '@/lib/whatsapp/webhook-processing-log';

/**
 * A read failed before anything was sent. `retryable` tells the wizard
 * it can replay the batch without messaging anyone twice.
 */
function notSentYet(reason: string, error: unknown) {
  console.error(`[broadcast] ${reason}:`, describeError(error));
  return NextResponse.json({ error: reason, retryable: true }, { status: 503 });
}

interface BroadcastResult {
  phone: string;
  status: 'sent' | 'failed';
  whatsapp_message_id?: string;
  error?: string;
}

/**
 * Two input shapes are accepted:
 *
 *   NEW (preferred — supports per-recipient variable substitution):
 *     {
 *       recipients: Array<{ phone: string; params: string[] }>,
 *       template_name, template_language
 *     }
 *
 *   LEGACY (all phones receive the same params — kept so existing
 *   callers don't break):
 *     {
 *       phone_numbers: string[],
 *       template_params: string[],
 *       template_name, template_language
 *     }
 *
 * Previous implementation only supported the legacy shape, and the
 * sending hook was forced to ship every batch with `templateParams[0]`
 * — meaning every recipient got contact-0's personalization. The new
 * shape is what actually fixes that.
 */
interface NewRecipient {
  phone: string;
  /** Body variable values, one per {{N}}. Legacy field. */
  params?: string[];
  /**
   * Structured per-send values (header text variable, media URL
   * override, URL/COPY_CODE button values). When set, takes
   * precedence over `params` for the body too — see
   * sendTemplateMessage for the merge rules.
   */
  messageParams?: SendTimeParams;
}

// Kept for tabs opened before the server sent the campaigns
// (`./campaigns`), and for whoever posts a batch here directly.
//
// Launching a broadcast reaches every contact in the audience at once,
// so `admin` rather than `agent`.
export const POST = withRoute({ minRole: 'admin' }, async (ctx, request) => {
  const { supabase, userId, accountId } = ctx;
  try {
    // Per-user budget of batches: the wizard splits a campaign into many
    // calls to this route (see RATE_LIMITS.broadcast).
    const limit = checkRateLimit(`broadcast:${userId}`, RATE_LIMITS.broadcast);
    if (!limit.success) {
      return rateLimitResponse(limit);
    }

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json({ error: 'Request body must be a JSON object' }, { status: 400 });
    }
    const {
      recipients: newRecipients,
      phone_numbers,
      template_name,
      template_language,
      template_params,
    } = body;

    // Normalize to a list of {phone, params} regardless of shape.
    let recipients: NewRecipient[];
    if (Array.isArray(newRecipients) && newRecipients.length > 0) {
      recipients = newRecipients;
    } else if (Array.isArray(phone_numbers) && phone_numbers.length > 0) {
      const shared: string[] = Array.isArray(template_params)
        ? template_params
        : [];
      recipients = phone_numbers.map((phone: string) => ({
        phone,
        params: shared,
      }));
    } else {
      return NextResponse.json(
        {
          error:
            'Provide either `recipients` (preferred) or `phone_numbers` — must be a non-empty array',
        },
        { status: 400 }
      );
    }

    if (!template_name) {
      return NextResponse.json(
        { error: 'template_name is required' },
        { status: 400 }
      );
    }

    const { data: config, error: configError } = await supabaseAdmin()
      .from('whatsapp_config')
      .select('*')
      .eq('account_id', accountId)
      .maybeSingle();

    if (configError) {
      return notSentYet('Could not read the WhatsApp configuration', configError);
    }
    if (!config) {
      return NextResponse.json(
        {
          error:
            'WhatsApp not configured. Please set up your WhatsApp integration first.',
        },
        { status: 400 }
      );
    }

    const accessToken = decrypt(config.access_token);

    // Load the template row once so sendTemplateMessage can build
    // header + button components on each iteration. Loading inside
    // the loop would N+1 against Supabase for every recipient.
    // Guard against a malformed local row crashing every send in
    // the loop with the same opaque TypeError — fail loudly once.
    let templateRow: MessageTemplate | null;
    try {
      templateRow = await loadTemplateRow(supabase, accountId, template_name, template_language);
    } catch (error) {
      if (!(error instanceof TemplateMalformedError)) {
        return notSentYet('Could not read the message template', error);
      }
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    const { data: optOuts, error: optOutError } = await supabaseAdmin()
      .from('broadcast_opt_outs')
      .select('phone_normalized')
      .eq('account_id', accountId)
      .is('revoked_at', null)
      .in('phone_normalized', recipients.map((r) => sanitizePhoneForMeta(r.phone)));
    if (optOutError) {
      return notSentYet('Could not read who opted out', optOutError);
    }
    const optedOut = new Set(optOuts.map((row) => row.phone_normalized as string));

    const results: BroadcastResult[] = [];
    let sentCount = 0;
    let failedCount = 0;

    for (const recipient of recipients) {
      const sanitized = sanitizePhoneForMeta(recipient.phone);

      if (!isValidE164(sanitized)) {
        results.push({
          phone: recipient.phone,
          status: 'failed',
          error: 'Invalid phone number format',
        });
        failedCount++;
        continue;
      }

      if (optedOut.has(sanitized)) {
        results.push({ phone: recipient.phone, status: 'failed', error: 'Opted out of campaigns' });
        failedCount++;
        continue;
      }

      let sentMessageId: string | null = null;
      let lastError: string | null = null;
      try {
        sentMessageId = await sendWithPhoneVariants(sanitized, (to) =>
          sendTemplateMessage({
            phoneNumberId: config.phone_number_id,
            accessToken,
            to,
            templateName: template_name,
            language: template_language || 'en_US',
            template: templateRow ?? undefined,
            messageParams: recipient.messageParams,
            params: recipient.params ?? [],
          })
        );
      } catch (error) {
        lastError = error instanceof Error ? error.message : 'Unknown error';
      }

      if (sentMessageId) {
        results.push({
          phone: recipient.phone,
          status: 'sent',
          whatsapp_message_id: sentMessageId,
        });
        sentCount++;
      } else {
        console.error(
          `[broadcast] recipient ${results.length + 1} of ${recipients.length} not sent:`,
          maskPhones(lastError ?? 'Unknown error')
        );
        results.push({
          phone: recipient.phone,
          status: 'failed',
          error: lastError || 'Unknown error',
        });
        failedCount++;
      }
    }

    return NextResponse.json({
      success: true,
      total: recipients.length,
      sent: sentCount,
      failed: failedCount,
      results,
    });
  } catch (error) {
    console.error('Error in WhatsApp broadcast POST:', describeError(error));
    return NextResponse.json(
      { error: 'Failed to process broadcast' },
      { status: 500 }
    );
  }
});
