import { after } from 'next/server';

import { requireApiKey } from '@/lib/auth/api-context';
import { ok, fail, toApiErrorResponse } from '@/lib/api/v1/respond';
import { AccountConflictError } from '@/lib/db/repositories/account-errors';
import { createBroadcastWithRecipients } from '@/lib/db/repositories/broadcast.repo';
import { createContact, findContactByPhone } from '@/lib/db/repositories/contact.repo';
import { resolveAccountAuditUserId } from '@/lib/db/repositories/platform.repo';
import { getWhatsappConfig } from '@/lib/db/repositories/whatsapp.repo';
import { deliverMongoBroadcast } from '@/lib/whatsapp/broadcast-mongo';
import { decrypt } from '@/lib/whatsapp/encryption';
import { parseInternationalPhone } from '@/lib/whatsapp/phone-utils';
import { resolveAccountTemplateRow } from '@/lib/whatsapp/template-body';

export const maxDuration = 60;
const MAX_RECIPIENTS = 1000;

export async function POST(request: Request) {
  try {
    const ctx = await requireApiKey(request, 'broadcasts:send');

    const body = (await request.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    if (!body || typeof body !== 'object') {
      return fail('bad_request', 'Request body must be a JSON object', 400);
    }

    const templateName =
      typeof body.template_name === 'string' ? body.template_name : '';
    const recipients = Array.isArray(body.recipients) ? body.recipients : [];
    const name = typeof body.name === 'string' ? body.name : null;
    const templateLanguage =
      typeof body.template_language === 'string' ? body.template_language : null;

    if (!templateName) {
      return fail('bad_request', "'template_name' is required", 400);
    }
    if (recipients.length === 0) {
      return fail(
        'bad_request',
        "'recipients' must be a non-empty array of { to, params? }",
        400,
      );
    }
    if (recipients.length > MAX_RECIPIENTS) {
      return fail(
        'bad_request',
        `A broadcast is capped at ${MAX_RECIPIENTS} recipients per request; split larger sends`,
        400,
      );
    }

    const auditUserId = await resolveAccountAuditUserId(ctx.accountId);
    if (!auditUserId) {
      return fail('internal', 'Account owner could not be resolved', 500);
    }

    const config = await getWhatsappConfig(ctx.accountId);
    if (!config) {
      return fail(
        'whatsapp_not_configured',
        'WhatsApp not configured. Please set up your WhatsApp integration first.',
        400,
      );
    }

    const resolvedTemplate = await resolveAccountTemplateRow(
      ctx.accountId,
      templateName,
      templateLanguage,
    );
    if (resolvedTemplate.malformed) {
      return fail(
        'template_malformed',
        'Template row is malformed locally — run "Sync from Meta" in Settings to repair it before broadcasting.',
        500,
      );
    }

    const resolved: { contactId: string; phone: string; params: string[] }[] = [];
    let rejected = 0;

    for (const r of recipients) {
      const to = typeof r?.to === 'string' ? r.to : '';
      const sanitized = parseInternationalPhone(to);
      if (!sanitized) {
        rejected++;
        continue;
      }

      let contact = await findContactByPhone(ctx.accountId, sanitized);
      if (!contact) {
        try {
          contact = await createContact(ctx.accountId, auditUserId, {
            phone: sanitized,
            name: sanitized,
          });
        } catch (err) {
          if (err instanceof AccountConflictError) {
            contact = await findContactByPhone(ctx.accountId, sanitized);
          } else {
            throw err;
          }
        }
      }
      if (!contact) {
        return fail('internal', 'Failed to create contact', 500);
      }

      resolved.push({
        contactId: contact.id,
        phone: sanitized,
        params: Array.isArray(r?.params)
          ? r.params.filter((p: unknown): p is string => typeof p === 'string')
          : [],
      });
    }

    const seenContact = new Set<string>();
    const deduped = resolved.filter((r) => {
      if (seenContact.has(r.contactId)) return false;
      seenContact.add(r.contactId);
      return true;
    });

    if (deduped.length === 0) {
      return fail(
        'bad_request',
        'No recipients had a valid international phone number (leading + and country code, e.g. +14155550123)',
        400,
      );
    }

    const { broadcast, recipients: createdRecipients } =
      await createBroadcastWithRecipients(ctx.accountId, auditUserId, {
        name: name || `API broadcast (${templateName})`,
        templateName,
        templateLanguage: resolvedTemplate.language,
        status: 'sending',
        recipients: deduped.map((r) => ({
          contactId: r.contactId,
          templateParams: r.params,
        })),
      });

    const byContact = new Map(deduped.map((r) => [r.contactId, r]));
    const planned = createdRecipients.map((row) => {
      const r = byContact.get(row.contact_id ?? '')!;
      return { recipientRowId: row.id, phone: r.phone, params: r.params };
    });

    after(() =>
      deliverMongoBroadcast({
        broadcastId: broadcast.id,
        accountId: ctx.accountId,
        templateName,
        templateLanguage: resolvedTemplate.language,
        phoneNumberId: config.phone_number_id,
        accessToken: decrypt(config.access_token),
        templateRow: resolvedTemplate.row,
        planned,
      }),
    );

    return ok(
      {
        broadcast_id: broadcast.id,
        status: 'sending',
        total_recipients: planned.length,
        accepted: planned.length,
        rejected,
        duplicates: resolved.length - deduped.length,
      },
      202,
    );
  } catch (err) {
    return toApiErrorResponse(err);
  }
}
