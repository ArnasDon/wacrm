"use client";

import { useCallback, useEffect, useState } from "react";

import { useAuth } from "@/hooks/use-auth";
import { subscribeRealtimeTables } from "@/lib/realtime/client";
import {
  derivePresence,
  type PresenceRow,
  type PresenceStatus,
  type StoredPresence,
} from "@/lib/presence";

const RE_DERIVE_MS = 15_000;

type PresenceMap = Map<string, PresenceRow>;

interface UsePresenceResult {
  getPresence: (userId: string) => PresenceStatus;
  getRow: (userId: string) => PresenceRow | undefined;
  now: number;
}

/**
 * Live presence for every member of the caller's account. Reads `/api/presence`,
 * subscribes to the shared authenticated SSE stream, resyncs on reconnect,
 * and re-derives "offline" on a local timer.
 */
export function usePresence(enabled = true): UsePresenceResult {
  const { accountId } = useAuth();
  const [rows, setRows] = useState<PresenceMap>(() => new Map());
  const [now, setNow] = useState(() => Date.now());

  const active = enabled && !!accountId;

  useEffect(() => {
    if (!active || !accountId) return;

    let cancelled = false;

    const applyRow = (row: {
      user_id: string;
      status: StoredPresence;
      last_seen_at: string;
    }) => {
      if (!row.user_id) return;
      setRows((prev) => {
        const next = new Map(prev);
        next.set(row.user_id, {
          status: row.status,
          last_seen_at: row.last_seen_at,
        });
        return next;
      });
    };

    const loadSnapshot = async () => {
      try {
        const res = await fetch("/api/presence");
        if (!res.ok) return;
        const body = (await res.json()) as {
          presence?: Array<{
            user_id: string;
            status: StoredPresence;
            last_seen_at: string;
          }>;
        };
        if (cancelled) return;
        setRows((prev) => {
          const next = new Map(prev);
          for (const r of body.presence ?? []) {
            const incoming: PresenceRow = {
              status: r.status,
              last_seen_at: r.last_seen_at,
            };
            const existing = next.get(r.user_id);
            if (
              !existing ||
              new Date(incoming.last_seen_at) >= new Date(existing.last_seen_at)
            ) {
              next.set(r.user_id, incoming);
            }
          }
          return next;
        });
      } catch (err) {
        console.error(
          "[usePresence] initial fetch error:",
          err instanceof Error ? err.message : err,
        );
      }
    };

    const unsub = subscribeRealtimeTables(
      ["member_presence"],
      (payload) => {
        if (payload.eventType === "DELETE") {
          const old = payload.old as { user_id?: string };
          if (!old.user_id) return;
          setRows((prev) => {
            if (!prev.has(old.user_id!)) return prev;
            const next = new Map(prev);
            next.delete(old.user_id!);
            return next;
          });
          return;
        }
        applyRow(
          payload.new as {
            user_id: string;
            status: StoredPresence;
            last_seen_at: string;
          },
        );
      },
      (connected, isReconnect) => {
        if (connected && isReconnect) {
          void loadSnapshot();
        }
      },
    );

    void loadSnapshot();

    const tick = setInterval(() => setNow(Date.now()), RE_DERIVE_MS);

    return () => {
      cancelled = true;
      clearInterval(tick);
      unsub();
    };
  }, [active, accountId]);

  const getRow = useCallback(
    (userId: string): PresenceRow | undefined => rows.get(userId),
    [rows],
  );

  const getPresence = useCallback(
    (userId: string): PresenceStatus => {
      const row = rows.get(userId);
      return derivePresence(row?.status, row?.last_seen_at, now);
    },
    [rows, now],
  );

  return { getPresence, getRow, now };
}
