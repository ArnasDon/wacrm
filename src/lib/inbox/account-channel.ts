import type {
  RealtimePostgresChangesPayload,
  SupabaseClient,
} from '@supabase/supabase-js';
import { subscribeInboxChannel } from './realtime';

type Payload = RealtimePostgresChangesPayload<Record<string, unknown>>;

export interface AccountListener {
  conversation?: (payload: Payload) => void;
  /** Only this person's. */
  notification?: (payload: Payload) => void;
  call?: (payload: Payload) => void;
  /** Whether changes are arriving right now. */
  connected?: (ready: boolean) => void;
}

interface Shared {
  listeners: Set<AccountListener>;
  ready: boolean;
  stop: () => void;
  closing?: ReturnType<typeof setTimeout>;
}

/** One per client, person and account. In the app there is only one client. */
const open = new WeakMap<SupabaseClient, Map<string, Shared>>();

/**
 * The tab's single Realtime channel for its account. Every filter is checked
 * before the policies are, so a change costs nothing to the tabs of the other
 * accounts; without one, it is evaluated against every tab there is.
 *
 * DELETE goes unfiltered: only the primary key travels in it, so a filter by
 * account would never match. Deletions are few, and say nothing but an id.
 */
export function subscribeAccountChannel(
  client: SupabaseClient,
  { userId, accountId }: { userId: string; accountId: string },
  listener: AccountListener
): () => void {
  const key = `${userId}:${accountId}`;
  let channels = open.get(client);
  if (!channels) open.set(client, (channels = new Map()));
  let shared = channels.get(key);
  if (!shared) {
    const created: Shared = {
      listeners: new Set(),
      ready: false,
      stop: () => {},
    };
    const tell =
      (kind: 'conversation' | 'notification' | 'call') =>
      (payload: Payload) => {
        for (const one of [...created.listeners]) one[kind]?.(payload);
      };
    const table = (name: string) => ({ schema: 'public', table: name }) as const;
    const account = `account_id=eq.${accountId}`;
    channels.set(key, created);
    shared = created;
    created.listeners.add(listener);
    created.stop = subscribeInboxChannel(
      client,
      `account:${accountId}`,
      (channel) =>
        channel
          .on('postgres_changes', { event: 'INSERT', ...table('conversations'), filter: account }, tell('conversation'))
          .on('postgres_changes', { event: 'UPDATE', ...table('conversations'), filter: account }, tell('conversation'))
          .on('postgres_changes', { event: 'DELETE', ...table('conversations') }, tell('conversation'))
          .on('postgres_changes', { event: 'INSERT', ...table('notifications'), filter: `user_id=eq.${userId}` }, tell('notification'))
          .on('postgres_changes', { event: 'UPDATE', ...table('notifications'), filter: `user_id=eq.${userId}` }, tell('notification'))
          .on('postgres_changes', { event: '*', ...table('call_sessions'), filter: account }, tell('call')),
      (ready) => {
        created.ready = ready;
        for (const one of [...created.listeners]) one.connected?.(ready);
      }
    );
  } else {
    clearTimeout(shared.closing);
    shared.closing = undefined;
    shared.listeners.add(listener);
    if (shared.ready) listener.connected?.(true);
  }

  const joined = shared;
  return () => {
    if (!joined.listeners.delete(listener) || joined.listeners.size > 0) return;
    // Changing screens leaves and comes back within the same moment.
    joined.closing = setTimeout(() => {
      joined.stop();
      channels.delete(key);
    }, 0);
  };
}
