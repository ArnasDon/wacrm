'use client';
import { useEffect, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { subscribeAccountChannel } from '@/lib/inbox/account-channel';
import { publishPulse, readPulse } from '@/lib/inbox/pulse';
import { useAuth } from '@/hooks/use-auth';
import { mergeUnreadState, type UnreadState } from '@/lib/inbox/unread';
import {
  INBOX_READ_EVENT,
  INBOX_SNAPSHOT_EVENT,
  INBOX_RECONCILE_MS,
  subscribeInboxRecovery,
  type InboxReadReceipt,
} from '@/lib/inbox/read-queue';

/**
 * Chats with something unread, recovered independently of the inbox route.
 *
 * Mounted once, in the sidebar, so it is also where the pulse of the tab is
 * taken: one small request that the inbox, the notifications, the calls and
 * the permissions share instead of asking each on their own.
 */
export function useTotalUnread(): number {
  const [state, setState] = useState({ scope: '', total: 0 });
  const { user, accountId } = useAuth();
  const userId = user?.id;
  const scope = userId && accountId ? `${userId}:${accountId}` : null;
  useEffect(() => {
    if (!userId || !accountId || !scope) return;
    const client = createClient();
    let disposed = false;
    let active = false;
    let pending = false;
    let after: string | null = null;
    let access: string | null = null;
    /** The chats heard of so far: those unread at first, then what changes. */
    const counts = new Map<string, UnreadState>();
    const changed = new Map<string, number>();
    const deleted = new Set<string>();
    /** Unread chats beyond the ones known by name (the first answer is capped). */
    let others = 0;
    let generation = 0;
    const unread = () =>
      [...counts.values()].filter((row) => row.unread_count > 0).length;
    const publish = () => {
      setState({ scope, total: Math.max(0, unread() + others) });
      window.dispatchEvent(
        new CustomEvent(INBOX_SNAPSHOT_EVENT, { detail: [...counts.values()] })
      );
    };
    const merge = (row: UnreadState) =>
      counts.set(
        row.id,
        mergeUnreadState(counts.get(row.id), { ...counts.get(row.id), ...row })
      );
    const apply = (row: UnreadState) => {
      merge(row);
      changed.set(row.id, ++generation);
      publish();
    };
    const resync = async () => {
      if (disposed) return;
      if (active) {
        pending = true;
        return;
      }
      active = true;
      try {
        do {
          pending = false;
          const before = generation;
          const known = new Map(counts);
          const pulse = await readPulse(client, after);
          if (disposed || !pulse) return;
          // What the server counted, less what this answer and the previous
          // ones account for. Events that arrived meanwhile are on top.
          const counted = pulse.more ? new Map<string, UnreadState>() : known;
          for (const row of pulse.rows)
            counted.set(row.id, mergeUnreadState(counted.get(row.id), row));
          others =
            pulse.unread -
            [...counted.values()].filter((row) => row.unread_count > 0).length;
          if (pulse.more)
            for (const id of counts.keys())
              if ((changed.get(id) ?? 0) <= before) counts.delete(id);
          for (const row of pulse.rows)
            // One deleted while this was on its way stays deleted.
            if (!deleted.has(row.id)) merge(row);
          after = pulse.at;
          publish();
          if (access !== null && pulse.access !== access)
            window.dispatchEvent(new Event('workspace-permissions-updated'));
          access = pulse.access;
          publishPulse(scope, pulse);
        } while (pending && !disposed);
      } finally {
        active = false;
      }
    };
    const recover = subscribeInboxRecovery(() => {
      void resync();
    });
    const acknowledge = (event: Event) => {
      const receipt = (event as CustomEvent<InboxReadReceipt>).detail;
      apply({
        id: receipt.conversation_id,
        unread_count: receipt.unread_count,
        unread_revision: receipt.unread_revision,
      });
    };
    window.addEventListener(INBOX_READ_EVENT, acknowledge);
    const stop = subscribeAccountChannel(
      client,
      { userId, accountId },
      {
        conversation: (payload) => {
          if (payload.eventType === 'DELETE') {
            const id = payload.old.id as string;
            counts.delete(id);
            deleted.add(id);
            changed.set(id, ++generation);
            publish();
          } else apply(payload.new as unknown as UnreadState);
        },
      }
    );
    // A connected socket can silently miss a change (e.g. server-side rate
    // limiting). The pulse bounds that staleness while the tab is visible.
    const interval = setInterval(() => {
      if (document.visibilityState === 'visible' && navigator.onLine)
        void resync();
    }, INBOX_RECONCILE_MS);
    void resync();
    return () => {
      clearInterval(interval);
      disposed = true;
      recover();
      window.removeEventListener(INBOX_READ_EVENT, acknowledge);
      stop();
    };
  }, [userId, accountId, scope]);
  return scope && state.scope === scope ? state.total : 0;
}
