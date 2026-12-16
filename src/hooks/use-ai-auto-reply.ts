"use client";

import { useEffect, useState } from "react";

// Account AI status is the same for every conversation, so it is cached
// per account and reused across thread switches instead of hitting
// /api/ai/config every time the agent opens a chat. Keyed by accountId (a
// multi-account user must not see the previous account's status), and only
// *successful* fetches stay cached: a transient failure must not hide the
// AI controls for the rest of the session.
const cache = new Map<string, Promise<boolean | null>>();

async function fetchAutoReply(): Promise<boolean | null> {
  try {
    const res = await fetch("/api/ai/config", { cache: "no-store" });
    if (!res.ok) return null;
    const config = await res.json();
    // Live only when configured, the master switch is on and the inbound
    // bot is enabled.
    return Boolean(config?.configured && config?.is_active && config?.auto_reply_enabled);
  } catch {
    return null;
  }
}

/** Whether the account's AI answers customers. False until it is known. */
export function useAiAutoReply(accountId: string | null | undefined): boolean {
  const [status, setStatus] = useState<{ accountId: string; on: boolean } | null>(null);
  useEffect(() => {
    if (!accountId) return;
    let alive = true;
    let request = cache.get(accountId);
    if (!request) {
      request = fetchAutoReply();
      cache.set(accountId, request);
    }
    void request.then((on) => {
      if (on === null) cache.delete(accountId);
      if (alive) setStatus({ accountId, on: on ?? false });
    });
    return () => { alive = false; };
  }, [accountId]);
  return status?.accountId === accountId && status?.on === true;
}
