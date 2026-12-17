// ============================================================
// Who does not want campaigns (PRIV-010). Only campaigns: a chat message,
// an automation or a flow still reaches them.
//
// The rule is applied by the database when each person is about to be sent to
// (`claim_broadcast_recipient`), so it holds for every way of launching one.
// ============================================================

import { log } from '@/lib/observability/log';
import { supabaseAdmin } from '@/lib/supabase/admin';

/** Used while the account has not chosen its own. */
export const DEFAULT_OPT_OUT_KEYWORDS: readonly string[] = [
  'baja',
  'darme de baja',
  'no quiero publicidad',
  'stop',
  'unsubscribe',
  'opt out',
  '수신거부',
  '광고 수신거부',
];

/** Letters and digits only: «¡BAJA!» and «Bája.» are the same request. */
export function normalizeKeyword(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** The whole message has to be the keyword: «la baja de precio» is not. */
export function isOptOutText(text: string, keywords: readonly string[]): boolean {
  const said = normalizeKeyword(text);
  return said !== '' && keywords.some((keyword) => normalizeKeyword(keyword) === said);
}

export async function readOptOutKeywords(accountId: string): Promise<readonly string[]> {
  const { data, error } = await supabaseAdmin()
    .from('broadcast_settings')
    .select('opt_out_keywords')
    .eq('account_id', accountId)
    .maybeSingle();
  if (error) throw error;
  return (data?.opt_out_keywords as string[] | null | undefined) ?? DEFAULT_OPT_OUT_KEYWORDS;
}

/** True when this changed something. */
export async function setOptOut(
  accountId: string,
  contactId: string,
  optedOut: boolean,
  by: { source: 'keyword' } | { source: 'manual'; userId: string }
): Promise<boolean> {
  const { data, error } = await supabaseAdmin().rpc('set_broadcast_opt_out', {
    p_account: accountId,
    p_contact: contactId,
    p_opted_out: optedOut,
    p_source: by.source,
    p_user: by.source === 'manual' ? by.userId : null,
  });
  if (error) throw error;
  if (data) {
    log.event(optedOut ? 'campaign.opted_out' : 'campaign.opted_in', {
      accountId,
      contactId,
      code: by.source,
    });
  }
  return data === true;
}

/**
 * For every text a customer sends. True when it asked to stop receiving
 * campaigns; the message is still stored and answered like any other.
 * Throws if it could not be saved, so that a queued message tries again.
 */
export async function handleOptOutKeyword(message: {
  accountId: string;
  contactId: string;
  text: string | null | undefined;
}): Promise<boolean> {
  const { accountId, contactId, text } = message;
  // No keyword is this long: most messages end here, without a query.
  if (!text || text.length > 80) return false;
  if (!isOptOutText(text, await readOptOutKeywords(accountId))) return false;
  await setOptOut(accountId, contactId, true, { source: 'keyword' });
  return true;
}
