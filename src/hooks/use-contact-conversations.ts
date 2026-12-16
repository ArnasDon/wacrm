"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";

/** Conversation of each contact, for lists that link a contact to its chat. */
export function useContactConversations(contactIds: string[], enabled: boolean): ReadonlyMap<string, string> {
  const key = enabled ? [...new Set(contactIds)].sort().join(",") : "";
  const [loaded, setLoaded] = useState<{ key: string; rows: ReadonlyMap<string, string> }>({ key: "", rows: new Map() });
  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    void createClient().from("conversations").select("id, contact_id").in("contact_id", key.split(","))
      .abortSignal(controller.signal)
      .then(({ data, error }) => {
        if (controller.signal.aborted) return;
        if (error) {
          console.error("Failed to load the contacts' conversations:", error.message);
          return;
        }
        setLoaded({ key, rows: new Map(data.map((row) => [row.contact_id as string, row.id as string])) });
      });
    return () => controller.abort();
  }, [key]);
  return loaded.rows;
}
