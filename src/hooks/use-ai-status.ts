"use client";

import { useEffect, useState } from "react";
import type { AiStatus } from "@/lib/ai/status";

/** An automation can be switched on from another tab or by a teammate. */
const REFRESH_MS = 60_000;

/**
 * Whether the AI answers in this chat and why (`GET /api/ai/status`). Null
 * until it is known and whenever it cannot be confirmed, so the caller never
 * shows a guess. `version` forces a new read when the chat changes.
 */
export function useAiStatus(conversationId: string | null | undefined, version = ""): AiStatus | null {
  const [loaded, setLoaded] = useState<{ id: string; status: AiStatus | null } | null>(null);

  useEffect(() => {
    if (!conversationId) return;
    const id = conversationId;
    const controller = new AbortController();
    const load = async () => {
      if (document.visibilityState === "hidden") return;
      let status: AiStatus | null = null;
      try {
        const response = await fetch(`/api/ai/status?conversation=${id}`, { cache: "no-store", signal: controller.signal });
        if (response.ok) status = await response.json();
      } catch {
        // Offline, or the chat was closed. Unknown either way.
      }
      if (!controller.signal.aborted) setLoaded({ id, status });
    };
    void load();
    const timer = setInterval(load, REFRESH_MS);
    document.addEventListener("visibilitychange", load);
    return () => {
      controller.abort();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", load);
    };
  }, [conversationId, version]);

  return loaded && loaded.id === conversationId ? loaded.status : null;
}
