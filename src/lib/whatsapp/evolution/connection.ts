// AG LABS: connect, inspect and disconnect an account's Evolution instance.
// One instance per account, named after the account id, so an account can
// only ever reach its own instance. See docs/aglabs/adr/0001.
import crypto from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { decrypt, encrypt } from '@/lib/whatsapp/encryption';
import {
  EvolutionApiError,
  type EvolutionClient,
  type EvolutionQrCode,
} from './client';
import {
  evolutionInstanceNameForAccount,
  evolutionPhoneNumberId,
} from './provider';

export type EvolutionConnectionErrorCode =
  'not_configured' | 'meta_connected' | 'not_evolution' | 'instance_missing';

export class EvolutionConnectionError extends Error {
  constructor(readonly code: EvolutionConnectionErrorCode) {
    super(code);
    this.name = 'EvolutionConnectionError';
  }
}

export interface EvolutionStateView {
  available: true;
  provider: 'evolution' | null;
  /** `none`: the account has no WhatsApp connection yet. */
  state: 'none' | 'open' | 'connecting' | 'close';
  qr: EvolutionQrCode | null;
  phoneNumber: string | null;
  profileName: string | null;
}

export type EvolutionConnectionView =
  | { available: false }
  | { available: true; provider: 'meta' }
  | EvolutionStateView;

interface Deps {
  db: SupabaseClient;
  client: EvolutionClient | null;
  accountId: string;
}

interface ConfigRow {
  provider: string | null;
  evolution_instance: string | null;
  access_token: string;
  status: string | null;
}

const NONE: EvolutionStateView = {
  available: true,
  provider: null,
  state: 'none',
  qr: null,
  phoneNumber: null,
  profileName: null,
};

async function loadConfig(db: SupabaseClient, accountId: string) {
  const { data, error } = await db
    .from('whatsapp_config')
    .select('provider, evolution_instance, access_token, status')
    .eq('account_id', accountId)
    .maybeSingle();
  if (error) throw new Error(`whatsapp_config lookup failed: ${error.message}`);
  return data as ConfigRow | null;
}

async function syncStatus(
  db: SupabaseClient,
  accountId: string,
  current: string | null,
  open: boolean
) {
  const next = open ? 'connected' : 'disconnected';
  if (current === next) return;
  await db
    .from('whatsapp_config')
    .update({
      status: next,
      connected_at: open ? new Date().toISOString() : null,
    })
    .eq('account_id', accountId)
    .eq('provider', 'evolution');
}

/** Current state; while not linked, includes the QR code to scan. */
export async function getEvolutionConnection(
  deps: Deps
): Promise<EvolutionConnectionView> {
  const { db, client, accountId } = deps;
  if (!client) return { available: false };
  const row = await loadConfig(db, accountId);
  if (!row) return NONE;
  if (row.provider !== 'evolution' || !row.evolution_instance) {
    return { available: true, provider: 'meta' };
  }

  const instance = row.evolution_instance;
  const info = await client.fetchInstance(instance);
  if (info?.state === 'open') {
    await syncStatus(db, accountId, row.status, true);
    return {
      available: true,
      provider: 'evolution',
      state: 'open',
      qr: null,
      phoneNumber: info.phoneNumber,
      profileName: info.profileName,
    };
  }

  await syncStatus(db, accountId, row.status, false);
  if (!info) {
    // The instance was removed on the Evolution side; the user can
    // disconnect and connect again.
    return { ...NONE, provider: 'evolution', state: 'close' };
  }
  const result = await client.connect(instance, decrypt(row.access_token));
  return {
    ...NONE,
    provider: 'evolution',
    state: result.state === 'open' ? 'open' : 'connecting',
    qr: result.state === 'connecting' ? result.qr : null,
  };
}

/**
 * Creates the account's instance with its own key and webhook secret and
 * saves it, or resumes pairing when it already exists.
 */
export async function startEvolutionConnection(
  deps: Deps & { userId: string; webhookUrlFor: (instance: string) => string }
): Promise<EvolutionConnectionView> {
  const { db, client, accountId, userId } = deps;
  if (!client) throw new EvolutionConnectionError('not_configured');

  const existing = await loadConfig(db, accountId);
  if (existing && existing.provider !== 'evolution') {
    throw new EvolutionConnectionError('meta_connected');
  }
  if (existing) return getEvolutionConnection(deps);

  const instance = evolutionInstanceNameForAccount(accountId);
  const secret = crypto.randomBytes(32).toString('hex');
  const webhook = { url: deps.webhookUrlFor(instance), secret };

  let created;
  try {
    created = await client.createInstance({ instanceName: instance, webhook });
  } catch (err) {
    // A leftover from an earlier attempt that never got saved: replace it.
    if (
      err instanceof EvolutionApiError &&
      (err.status === 403 || err.status === 409) &&
      /already in use|already exists/i.test(err.message)
    ) {
      await client.deleteInstance(instance);
      created = await client.createInstance({
        instanceName: instance,
        webhook,
      });
    } else {
      throw err;
    }
  }

  const { error } = await db.from('whatsapp_config').insert({
    account_id: accountId,
    user_id: userId,
    provider: 'evolution',
    evolution_instance: instance,
    phone_number_id: evolutionPhoneNumberId(instance),
    access_token: encrypt(created.token),
    evolution_webhook_secret: encrypt(secret),
    status: 'disconnected',
  });
  if (error) {
    // Another request saved this account's row first; it owns the instance.
    if ((error as { code?: string }).code === '23505') {
      return getEvolutionConnection(deps);
    }
    await client.deleteInstance(instance).catch(() => undefined);
    throw new Error(`Could not save the WhatsApp connection: ${error.message}`);
  }

  const qr =
    created.qr ??
    (await client
      .connect(instance, created.token)
      .then((r) => (r.state === 'connecting' ? r.qr : null)));
  return { ...NONE, provider: 'evolution', state: 'connecting', qr };
}

/** Unlinks the phone, deletes the instance and removes the connection. */
export async function disconnectEvolution(deps: Deps): Promise<void> {
  const { db, client, accountId } = deps;
  if (!client) throw new EvolutionConnectionError('not_configured');
  const row = await loadConfig(db, accountId);
  if (!row) return;
  if (row.provider !== 'evolution' || !row.evolution_instance) {
    throw new EvolutionConnectionError('not_evolution');
  }
  try {
    await client.logout(row.evolution_instance, decrypt(row.access_token));
  } catch {
    // Already logged out, or the instance is gone; deleting covers both.
  }
  await client.deleteInstance(row.evolution_instance);
  const { error } = await db
    .from('whatsapp_config')
    .delete()
    .eq('account_id', accountId)
    .eq('provider', 'evolution');
  if (error)
    throw new Error(`Could not remove the connection: ${error.message}`);
}

/** Start a new pairing without replacing the instance, webhook or CRM history. */
export async function reconnectEvolution(
  deps: Deps
): Promise<EvolutionConnectionView> {
  const { db, client, accountId } = deps;
  if (!client) throw new EvolutionConnectionError('not_configured');
  const row = await loadConfig(db, accountId);
  if (row?.provider !== 'evolution' || !row.evolution_instance) {
    throw new EvolutionConnectionError('not_evolution');
  }

  const instance = row.evolution_instance;
  const info = await client.fetchInstance(instance);
  if (!info) throw new EvolutionConnectionError('instance_missing');
  if (info.state !== 'open') return getEvolutionConnection(deps);

  const token = decrypt(row.access_token);
  try {
    await client.logout(instance, token);
  } catch (err) {
    // The provider can report an error after closing the session, or another
    // admin may already have started pairing. Trust a fresh provider state.
    const state = await client
      .connectionState(instance, token)
      .catch(() => null);
    if (!state || state === 'open') throw err;
  }
  await syncStatus(db, accountId, row.status, false);
  const result = await client.connect(instance, token);
  if (result.state === 'open') return getEvolutionConnection(deps);

  return { ...NONE, provider: 'evolution', state: 'connecting', qr: result.qr };
}

/**
 * Reopens the current session without a new QR code. Only for an open
 * connection; a lost one needs reconnectEvolution (new QR code).
 */
export async function restartEvolution(
  deps: Deps
): Promise<EvolutionConnectionView> {
  const { db, client, accountId } = deps;
  if (!client) throw new EvolutionConnectionError('not_configured');
  const row = await loadConfig(db, accountId);
  if (row?.provider !== 'evolution' || !row.evolution_instance) {
    throw new EvolutionConnectionError('not_evolution');
  }
  const instance = row.evolution_instance;
  const info = await client.fetchInstance(instance);
  if (!info) throw new EvolutionConnectionError('instance_missing');
  if (info.state === 'open') {
    await client.restart(instance, decrypt(row.access_token));
  }
  return getEvolutionConnection(deps);
}

/** Keeps whatsapp_config.status in step with connection.update events. */
export async function applyEvolutionConnectionState(
  db: SupabaseClient,
  instance: string,
  state: 'open' | 'connecting' | 'close'
): Promise<void> {
  if (state === 'connecting') return;
  const open = state === 'open';
  await db
    .from('whatsapp_config')
    .update({
      status: open ? 'connected' : 'disconnected',
      connected_at: open ? new Date().toISOString() : null,
    })
    .eq('provider', 'evolution')
    .eq('evolution_instance', instance);
}
