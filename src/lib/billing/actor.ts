/**
 * Who is calling the client billing routes (/api/billing/*).
 *
 * Unlike requireRole(), this works for a workspace that billing has
 * suspended (plan expired or cancelled): its members must still be able
 * to see why and pay. It reads the profile and account with the service
 * role, so nothing here depends on RLS, and refuses only an account the
 * platform admin suspended by hand. Server-only.
 */

import type { SupabaseClient } from '@supabase/supabase-js';

import { createClient } from '@/lib/supabase/server';
import { supabaseAdmin } from '@/lib/automations/admin-client';
import { ForbiddenError, UnauthorizedError } from '@/lib/auth/account';
import { hasMinRole, isAccountRole, type AccountRole } from '@/lib/auth/roles';
import { getT } from '@/lib/i18n/translate';

const t = getT('LibErrors.auth');

export interface BillingActor {
  userId: string;
  accountId: string;
  role: AccountRole;
  accountName: string;
  billingPhone: string | null;
  /** Suspended because the plan ran out; paying lifts it. */
  suspendedForBilling: boolean;
  /** Service-role client: use only for this account. */
  db: SupabaseClient;
}

export async function requireBillingActor(min: AccountRole = 'viewer'): Promise<BillingActor> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new UnauthorizedError();

  const db = supabaseAdmin();
  const { data: profile, error } = await db
    .from('profiles')
    .select('account_id, account_role')
    .eq('user_id', user.id)
    .maybeSingle();
  if (error) {
    console.error('[billing actor] profile lookup failed:', error.message);
    throw new ForbiddenError(t('loadContext'));
  }
  if (!profile?.account_id || !isAccountRole(profile.account_role)) {
    throw new ForbiddenError(t('notLinked'));
  }

  // billing_phone arrives with migration 066; retry without it before.
  let { data: account, error: accountErr } = await db
    .from('accounts')
    .select('id, name, suspended_at, suspended_for_billing, billing_phone')
    .eq('id', profile.account_id)
    .maybeSingle();
  if (accountErr?.code === '42703') {
    ({ data: account, error: accountErr } = await db
      .from('accounts')
      .select('id, name, suspended_at, suspended_for_billing')
      .eq('id', profile.account_id)
      .maybeSingle());
  }
  if (accountErr || !account) {
    if (accountErr) console.error('[billing actor] account lookup failed:', accountErr.message);
    throw new ForbiddenError(t('notLinked'));
  }
  const row = account as {
    name: string;
    suspended_at: string | null;
    suspended_for_billing: boolean | null;
    billing_phone?: string | null;
  };
  if (row.suspended_at && !row.suspended_for_billing) throw new ForbiddenError(t('suspended'));
  if (!hasMinRole(profile.account_role, min)) {
    throw new ForbiddenError(t('requiresRole', { min: t(`roleNames.${min}`) }));
  }
  return {
    userId: user.id,
    accountId: profile.account_id,
    role: profile.account_role,
    accountName: row.name,
    billingPhone: row.billing_phone ?? null,
    suspendedForBilling: Boolean(row.suspended_at && row.suspended_for_billing),
    db,
  };
}
