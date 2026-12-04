// ============================================================
// Platform administration (migration 063).
//
// A platform admin is whoever runs this deployment (the reseller). It is
// separate from the owner / admin / agent / viewer roles inside each
// client account: membership is a row in `platform_admins`, added by hand
// in the SQL editor. Server-only (reads cookies through the SSR client).
// ============================================================

import { createClient as createAdminClient, type SupabaseClient } from '@supabase/supabase-js';

import { createClient } from '@/lib/supabase/server';
import { ForbiddenError, UnauthorizedError } from '@/lib/auth/account';
export * from './query';
export * from './types';

export interface PlatformAdminContext {
  userId: string;
  /** Service-role client: bypasses RLS, so use it only after this check. */
  admin: SupabaseClient;
}

export function platformServiceClient(): SupabaseClient {
  return createAdminClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  );
}

/**
 * Resolve the caller and confirm they are a platform admin. The lookup
 * uses the service role, so it does not depend on the select-self policy
 * (or on the caller's own account being active).
 */
export async function requirePlatformAdmin(): Promise<PlatformAdminContext> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new UnauthorizedError();

  const admin = platformServiceClient();
  const { data, error } = await admin
    .from('platform_admins')
    .select('user_id')
    .eq('user_id', user.id)
    .maybeSingle();
  if (error) {
    console.error('[platform] admin lookup failed:', error.message);
    throw new ForbiddenError();
  }
  if (!data) throw new ForbiddenError();
  return { userId: user.id, admin };
}
