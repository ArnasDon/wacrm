import { decrypt } from './encryption';

interface StoredConnection {
  phone_number_id: string;
  waba_id?: string | null;
  access_token?: string | null;
}

export function resolveAccessTokenForSave(
  input: unknown,
  stored: StoredConnection | null,
  phoneNumberId: string,
  wabaId?: string | null,
): string {
  if (typeof input === 'string' && input.trim()) return input.trim();
  if (input !== undefined) throw new Error('A replacement token cannot be empty');
  if (!stored?.access_token || stored.phone_number_id !== phoneNumberId
    || (stored.waba_id || null) !== (wabaId || null)) {
    throw new Error('Credentials are required for this connection');
  }
  return decrypt(stored.access_token);
}
