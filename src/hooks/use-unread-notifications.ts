"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { subscribeAccountChannel } from "@/lib/inbox/account-channel";
import { latestPulse, subscribePulse } from "@/lib/inbox/pulse";
import type { Notification } from "@/types";

/**
 * Count of unread notifications for the current user. Used by the
 * sidebar to surface a badge on the Notifications nav entry.
 *
 * The number comes from the tab's pulse (use-total-unread), every 15 s;
 * Realtime moves it in between.
 */
export function useUnreadNotifications(surface = "sidebar"): number {
  const { user, accountId } = useAuth();
  const userId = user?.id;
  const scope = userId && accountId ? `${userId}:${accountId}` : null;
  const [state, setState] = useState({ scope, count: 0 });

  useEffect(() => {
    if (!userId || !accountId || !scope) return;
    const supabase = createClient();
    const set = (count: (before: number) => number) =>
      setState((before) => ({ scope, count: Math.max(0, count(before.scope === scope ? before.count : 0)) }));

    const known = latestPulse(scope);
    if (known) set(() => known.notifications);
    const stopPulse = subscribePulse((pulse) => set(() => pulse.notifications));

    // Turn the tasks that are due into notifications. Best effort, and once:
    // the phone's bar and the sidebar are both on the page.
    if (surface === "sidebar") void supabase.rpc("process_due_tasks").then(() => {}, () => {});

    const stopChannel = subscribeAccountChannel(supabase, { userId, accountId }, {
      notification: (payload) => {
        const row = payload.new as Partial<Notification>;
        if (payload.eventType === "INSERT") {
          if (!row.read_at) set((n) => n + 1);
        } else if (row.read_at) {
          // Updates here only ever set read_at (marking a notification
          // read). Derive purely from the new row so we don't rely on
          // payload.old columns, which require REPLICA IDENTITY FULL.
          set((n) => n - 1);
        }
      },
    });

    return () => {
      stopPulse();
      stopChannel();
    };
  }, [surface, userId, accountId, scope]);

  return state.scope === scope ? state.count : 0;
}
