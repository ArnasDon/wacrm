"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";

/** The ids travel in the URL: a longer list is rejected before reaching the database. */
const GROUP_SIZE = 50;

/** Conversation of each contact, for lists that link a contact to its chat. */
export function useContactConversations(contactIds: string[], enabled: boolean): ReadonlyMap<string, string> {
  const key = enabled ? [...new Set(contactIds)].sort().join(",") : "";
  const [loaded, setLoaded] = useState<{ key: string; rows: ReadonlyMap<string, string> }>({ key: "", rows: new Map() });
  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    const ids = key.split(",");
    const groups = Array.from({ length: Math.ceil(ids.length / GROUP_SIZE) }, (_, i) => ids.slice(i * GROUP_SIZE, (i + 1) * GROUP_SIZE));
    const supabase = createClient();
    void Promise.all(groups.map((group) => supabase.from("conversations").select("id, contact_id").in("contact_id", group)
      .abortSignal(controller.signal)))
      .then((results) => {
        if (controller.signal.aborted) return;
        const error = results.find((result) => result.error)?.error;
        if (error) {
          console.error("Failed to load the contacts' conversations:", error.message);
          return;
        }
        const rows = results.flatMap((result) => result.data ?? []);
        setLoaded({ key, rows: new Map(rows.map((row) => [row.contact_id as string, row.id as string])) });
      });
    return () => controller.abort();
  }, [key]);
  return loaded.rows;
}
