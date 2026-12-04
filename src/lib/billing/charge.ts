/**
 * Per-message billing (migration 064).
 *
 * Every template message goes out through sendBilledTemplateMessage():
 * it charges the client's wallet for the template's category, sends,
 * and refunds the charge if Meta rejects the send. A client with no
 * active plan is not metered (the database answers "no charge").
 *
 * Fails open: if the billing lookup itself errors (database hiccup,
 * migration 064 not applied yet, Supabase not configured), the message
 * is sent uncharged and the error is logged, so a billing problem never
 * stops a client's messaging. Only a real "wallet too low" refuses.
 */

import type { SupabaseClient } from '@supabase/supabase-js';

import { supabaseAdmin } from '@/lib/automations/admin-client';
import { sendTemplateMessage } from '@/lib/whatsapp/meta-api';
import { getT } from '@/lib/i18n/translate';

type SendArgs = Parameters<typeof sendTemplateMessage>[0];
type SendResult = Awaited<ReturnType<typeof sendTemplateMessage>>;

const t = getT('Api');

export class InsufficientBalanceError extends Error {
  readonly code = 'insufficient_balance' as const;
  constructor() {
    super(t('billing.walletTooLow'));
    this.name = 'InsufficientBalanceError';
  }
}

export type MessageCategory = 'marketing' | 'utility' | 'authentication';

/** Meta's template category, lower-cased; unknown counts as marketing. */
export function templateCategory(category: string | null | undefined): MessageCategory {
  const c = (category ?? '').toLowerCase();
  return c === 'utility' || c === 'authentication' ? c : 'marketing';
}

export interface ChargeResult {
  /** False only when the wallet cannot cover the message. */
  ok: boolean;
  /** Ledger row to refund if the send fails; null when nothing was charged. */
  transactionId: string | null;
}

/** The service-role client, or null when Supabase isn't configured. */
export function billingDb(): SupabaseClient | null {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return null;
  return supabaseAdmin();
}

export async function chargeTemplateMessage(
  db: SupabaseClient | null,
  accountId: string,
  category: MessageCategory,
  reference: string,
): Promise<ChargeResult> {
  if (!db) return { ok: true, transactionId: null };
  try {
    const { data, error } = await db.rpc('billing_charge_message', {
      p_account_id: accountId,
      p_category: category,
      p_reference: reference,
    });
    if (error) {
      console.error('[billing] charge lookup failed, sending uncharged:', error.message ?? error);
      return { ok: true, transactionId: null };
    }
    const row = Array.isArray(data) ? data[0] : data;
    if (!row) return { ok: true, transactionId: null };
    return { ok: row.ok !== false, transactionId: (row.transaction_id as string | null) ?? null };
  } catch (err) {
    console.error('[billing] charge threw, sending uncharged:', err);
    return { ok: true, transactionId: null };
  }
}

export async function refundCharge(db: SupabaseClient | null, transactionId: string | null): Promise<void> {
  if (!db || !transactionId) return;
  try {
    const { error } = await db.rpc('billing_refund', {
      p_transaction_id: transactionId,
      p_description: 'Refund: message was not sent',
    });
    if (error) console.error('[billing] refund failed:', transactionId, error.message ?? error);
  } catch (err) {
    console.error('[billing] refund threw:', transactionId, err);
  }
}

/**
 * Charge, then send a template message. Throws InsufficientBalanceError
 * (nothing sent) when the wallet is too low; rethrows Meta's error
 * (after refunding) when the send fails.
 */
export async function sendBilledTemplateMessage(
  accountId: string,
  args: SendArgs,
  db: SupabaseClient | null = billingDb(),
): Promise<SendResult> {
  const charge = await chargeTemplateMessage(
    db,
    accountId,
    templateCategory(args.template?.category),
    args.templateName,
  );
  if (!charge.ok) throw new InsufficientBalanceError();
  try {
    return await sendTemplateMessage(args);
  } catch (err) {
    await refundCharge(db, charge.transactionId);
    throw err;
  }
}
