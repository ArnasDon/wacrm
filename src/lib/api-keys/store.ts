import { after } from 'next/server';

import {
  findActiveApiKeyByHash,
  getAccountNameById,
  touchApiKeyLastUsed,
} from '@/lib/db/repositories/platform.repo';
import { ApiError } from '@/lib/api/v1/respond';

/** Shape of an `api_keys` row as the auth path consumes it. */
export interface ApiKeyRow {
  id: string;
  account_id: string;
  created_by: string | null;
  name?: string;
  scopes: string[];
  expires_at?: string | null;
  revoked_at?: string | null;
}

/**
 * Look up an active key by its SHA-256 hash. Revoked and expired rows
 * are filtered inside `findActiveApiKeyByHash`.
 */
export async function findActiveKeyByHash(hash: string): Promise<ApiKeyRow | null> {
  try {
    return await findActiveApiKeyByHash(hash);
  } catch (err) {
    console.error('[api-keys/store] lookup error:', err instanceof Error ? err.message : err);
    throw new ApiError(
      'unavailable',
      'API key verification is temporarily unavailable; retry shortly',
      503,
    );
  }
}

export async function getAccountName(accountId: string): Promise<string | null> {
  try {
    return await getAccountNameById(accountId);
  } catch {
    return null;
  }
}

/**
 * Best-effort `last_used_at` bump (runs after response).
 */
export function touchLastUsed(id: string, accountId: string): void {
  after(async () => {
    try {
      await touchApiKeyLastUsed(accountId, id);
    } catch (err) {
      console.warn(
        '[api-keys/store] last_used_at bump failed:',
        err instanceof Error ? err.message : err,
      );
    }
  });
}
