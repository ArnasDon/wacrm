"use client";

import { useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import type { Message } from "@/types";

/**
 * The messages other ones reply to, by id. A quote can point further back
 * than what is loaded: those are read on their own.
 */
export function useQuotedMessages(
  conversationId: string | undefined,
  messages: Message[],
  hasOlder: boolean,
) {
  const [extra, setExtra] = useState<{ id?: string; rows: Message[] }>({ rows: [] });
  const quoted = useMemo(() => {
    const map = new Map<string, Message>();
    if (extra.id === conversationId) for (const row of extra.rows) map.set(row.id, row);
    for (const message of messages) map.set(message.id, message);
    return map;
  }, [conversationId, extra, messages]);

  const missing = useMemo(
    () =>
      hasOlder
        ? [...new Set(messages.flatMap((message) =>
            message.reply_to_message_id && !quoted.has(message.reply_to_message_id)
              ? [message.reply_to_message_id]
              : []))].sort().join(",")
        : "",
    [hasOlder, messages, quoted],
  );
  useEffect(() => {
    if (!conversationId || !missing) return;
    let cancelled = false;
    void createClient()
      .from("messages")
      .select("*")
      .eq("conversation_id", conversationId)
      .in("id", missing.split(","))
      .then(({ data }) => {
        // Without it the reply still reads; only the quote is missing.
        if (cancelled || !data?.length) return;
        setExtra((current) => ({
          id: conversationId,
          rows: [...(current.id === conversationId ? current.rows : []), ...(data as Message[])],
        }));
      });
    return () => {
      cancelled = true;
    };
  }, [conversationId, missing]);

  return quoted;
}
