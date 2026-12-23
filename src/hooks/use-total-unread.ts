"use client";

import { useEffect, useRef, useState } from "react";
import { subscribeRealtimeTables } from "@/lib/realtime/client";
import { applyUnreadChange, type UnreadChange } from "@/lib/inbox/unread-set";

/**
 * Count of conversations with at least one unread inbound message for
 * the current user's account. Reads `/api/conversations?unread_only=1`
 * and stays updated via the shared SSE stream (with reconnect resync).
 */
export function useTotalUnread(): number {
  const [total, setTotal] = useState(0);
  const unreadIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    let cancelled = false;

    const loadUnread = async () => {
      try {
        const res = await fetch("/api/conversations?unread_only=1&limit=500");
        if (!res.ok) return;
        const body = (await res.json()) as {
          conversations?: Array<{ id: string }>;
        };
        if (cancelled) return;
        const nextSet = new Set((body.conversations ?? []).map((c) => c.id));
        unreadIdsRef.current = nextSet;
        setTotal(nextSet.size);
      } catch {
        // transient network failure — next SSE event or reconnect will resync
      }
    };

    void loadUnread();

    const unsub = subscribeRealtimeTables(
      ["conversations"],
      (payload) => {
        const unreadIds = unreadIdsRef.current;
        applyUnreadChange(unreadIds, payload as unknown as UnreadChange);
        setTotal(unreadIds.size);
      },
      (connected, isReconnect) => {
        if (connected && isReconnect) {
          void loadUnread();
        }
      },
    );

    return () => {
      cancelled = true;
      unsub();
    };
  }, []);

  return total;
}
