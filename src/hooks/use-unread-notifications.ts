"use client";

import { useEffect, useState } from "react";
import { useAuth } from "@/hooks/use-auth";
import { subscribeRealtimeTables } from "@/lib/realtime/client";
import { unreadCountChange } from "@/lib/notifications/unread-count";
import type { Notification } from "@/types";

/**
 * Count of unread notifications for the current user. Reads `/api/notifications`
 * and subscribes to per-user SSE events (resyncing on reconnect).
 */
export function useUnreadNotifications(): number {
  const { accountId } = useAuth();
  const [count, setCount] = useState(0);

  useEffect(() => {
    if (!accountId) return;
    let cancelled = false;

    const loadCount = async () => {
      try {
        const res = await fetch("/api/notifications?limit=1");
        if (!res.ok) return;
        const body = (await res.json()) as { unread_count?: number };
        if (cancelled) return;
        setCount(typeof body.unread_count === "number" ? body.unread_count : 0);
      } catch {
        // transient network error
      }
    };

    void loadCount();

    const unsub = subscribeRealtimeTables(
      ["notifications"],
      (payload) => {
        const nextNew = payload.new as Partial<Notification> & { mark_all?: boolean };
        if (nextNew?.mark_all) {
          void loadCount();
          return;
        }
        const change = unreadCountChange(
          {
            eventType: payload.eventType,
            new: nextNew,
            old: payload.old as Partial<Notification>,
          },
          accountId,
        );
        if (change.kind === "refetch") {
          void loadCount();
        } else if (change.delta !== 0) {
          setCount((n) => Math.max(0, n + change.delta));
        }
      },
      (connected, isReconnect) => {
        if (connected && isReconnect) {
          void loadCount();
        }
      },
    );

    return () => {
      cancelled = true;
      unsub();
    };
  }, [accountId]);

  return accountId ? count : 0;
}
