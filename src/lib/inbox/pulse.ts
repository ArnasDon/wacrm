import type { SupabaseClient } from '@supabase/supabase-js';
import type { InboxQueue } from './store';

/**
 * What a tab at rest asks every 15 s, in one request (`inbox_pulse`,
 * migration 084). Realtime brings the changes as they happen, but it can drop
 * one without saying so: this is what finds it.
 */
export interface InboxPulse {
  /** Server clock: where the next one starts from. */
  at: string;
  /** Chats with something unread, all of them. */
  unread: number;
  queues: Record<InboxQueue, number>;
  /** What changed since the last one; at first, what is unread. */
  rows: PulseRow[];
  /** There were too many: read the list again instead. */
  more: boolean;
  /** The first of this tab: `rows` are the unread chats. */
  initial: boolean;
  /** Unread notifications. */
  notifications: number;
  /** A call this person can answer now. */
  ringing: string | null;
  /** This person has been called lately. */
  calls: boolean;
  /** Changes with the role or the permissions. */
  access: string | null;
}

export interface PulseRow {
  id: string;
  unread_count: number;
  unread_revision: number;
  updated_at: string;
  last_inbox_message_id: string | null;
}

export const INBOX_PULSE_EVENT = 'inbox-pulse';
/** Covers transactions that started before the last one and ended after it. */
const OVERLAP_MS = 60_000;

let latest: { scope: string; pulse: InboxPulse } | null = null;

/** The last one of this person and account, for whoever arrives later. */
export const latestPulse = (scope: string | null) =>
  latest && latest.scope === scope ? latest.pulse : null;

/** Hand it over to everyone. `scope` is `user:account`. */
export function publishPulse(scope: string, pulse: InboxPulse) {
  latest = { scope, pulse };
  window.dispatchEvent(new CustomEvent(INBOX_PULSE_EVENT, { detail: pulse }));
}

export function subscribePulse(listener: (pulse: InboxPulse) => void) {
  const receive = (event: Event) =>
    listener((event as CustomEvent<InboxPulse>).detail);
  window.addEventListener(INBOX_PULSE_EVENT, receive);
  return () => window.removeEventListener(INBOX_PULSE_EVENT, receive);
}

/** Null when it could not be read: nothing is known, so nothing changes. */
export async function readPulse(
  client: SupabaseClient,
  after: string | null
): Promise<InboxPulse | null> {
  const { data, error } = await client.rpc(
    'inbox_pulse',
    after
      ? { p_since: new Date(Date.parse(after) - OVERLAP_MS).toISOString() }
      : {}
  );
  return error || !data
    ? null
    : { ...(data as InboxPulse), initial: after === null };
}
