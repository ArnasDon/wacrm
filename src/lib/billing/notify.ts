/**
 * Renewal reminders and pay links on WhatsApp (migration 066).
 *
 * billing_renew_due() returns a notice for each workspace whose renewal
 * window opened ('renewal_due') or whose plan entered grace ('grace').
 * They are sent from the WhatsApp number connected to the platform
 * admin's own workspace, using an approved template named by
 * BILLING_NOTIFY_TEMPLATE (language BILLING_NOTIFY_TEMPLATE_LANG,
 * default en) with four body variables:
 *   {{1}} business name  {{2}} plan  {{3}} date  {{4}} payment link
 * Without the template variable, or without a connected number, nothing
 * is sent (logged). A failed send never blocks the billing cycle.
 */

import type { SupabaseClient } from '@supabase/supabase-js';

import { decrypt } from '@/lib/whatsapp/encryption';
import { sendTemplateMessage } from '@/lib/whatsapp/meta-api';

export interface BillingNotice {
  kind: 'renewal_due' | 'grace';
  account_id: string;
  phone: string | null;
  business: string;
  plan: string;
  /** Period end (renewal_due) or grace end (grace), ISO. */
  date: string;
}

export function paymentLink(): string {
  const site = (process.env.NEXT_PUBLIC_SITE_URL ?? '').replace(/\/+$/, '');
  return `${site}/settings?tab=billing`;
}

/** "12 Dec 2026" — the template text is the same for every client. */
export function noticeDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  });
}

export function noticeParams(n: BillingNotice): string[] {
  return [n.business || 'there', n.plan, noticeDate(n.date), paymentLink()];
}

/** The platform admin's connected WhatsApp number, if any. */
async function platformSender(db: SupabaseClient) {
  const { data: admins } = await db.from('platform_admins').select('user_id');
  const ids = (admins ?? []).map((a) => a.user_id as string);
  if (ids.length === 0) return null;
  const { data: profiles } = await db.from('profiles').select('account_id').in('user_id', ids);
  const accountIds = Array.from(new Set((profiles ?? []).map((p) => p.account_id as string)));
  if (accountIds.length === 0) return null;
  const { data: config } = await db
    .from('whatsapp_config')
    .select('phone_number_id, access_token, status')
    .in('account_id', accountIds)
    .eq('status', 'connected')
    .limit(1)
    .maybeSingle();
  if (!config?.phone_number_id || !config.access_token) return null;
  return { phoneNumberId: config.phone_number_id as string, accessToken: decrypt(config.access_token) };
}

export async function sendBillingNotices(
  db: SupabaseClient,
  notices: BillingNotice[],
): Promise<{ sent: number; skipped: number; failed: number }> {
  const result = { sent: 0, skipped: 0, failed: 0 };
  if (notices.length === 0) return result;
  const template = process.env.BILLING_NOTIFY_TEMPLATE;
  if (!template) {
    console.warn(`[billing notify] BILLING_NOTIFY_TEMPLATE not set; ${notices.length} notice(s) not sent`);
    result.skipped = notices.length;
    return result;
  }
  const sender = await platformSender(db).catch((err) => {
    console.error('[billing notify] sender lookup failed:', err);
    return null;
  });
  if (!sender) {
    console.warn('[billing notify] no connected WhatsApp number on the platform admin workspace');
    result.skipped = notices.length;
    return result;
  }
  const language = process.env.BILLING_NOTIFY_TEMPLATE_LANG || 'en';
  for (const n of notices) {
    if (!n.phone) {
      result.skipped++;
      continue;
    }
    try {
      await sendTemplateMessage({
        phoneNumberId: sender.phoneNumberId,
        accessToken: sender.accessToken,
        to: n.phone,
        templateName: template,
        language,
        params: noticeParams(n),
      });
      result.sent++;
    } catch (err) {
      result.failed++;
      console.error(`[billing notify] ${n.kind} to account ${n.account_id} failed:`, err);
    }
  }
  return result;
}
