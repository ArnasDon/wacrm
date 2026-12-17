"use client";

import { useEffect, useMemo, useState } from "react";
import { adsByMessage, type ConversationAd } from "@/lib/attribution/conversation-ads";
import { subscribeInboxChannel } from "@/lib/inbox/realtime";
import { createClient } from "@/lib/supabase/client";
import type { Message } from "@/types";

/**
 * Ads that brought the customer to the open chat, by the message that shows
 * each. They are few and may be saved after their message, so any change
 * reads them all again.
 */
export function useConversationAds(
  conversationId: string | undefined,
  messages: Message[],
  hasOlder: boolean,
  resyncToken: number,
): Map<string, ConversationAd> {
  const [state, setState] = useState<{ id?: string; ads: ConversationAd[] }>({ ads: [] });
  const [changes, setChanges] = useState(0);

  useEffect(() => {
    if (!conversationId) return;
    return subscribeInboxChannel(
      createClient(),
      `ads:${conversationId}`,
      (channel) =>
        channel.on(
          "postgres_changes",
          {
            event: "*",
            schema: "public",
            table: "conversation_ads",
            filter: `conversation_id=eq.${conversationId}`,
          },
          () => setChanges((count) => count + 1),
        ),
      undefined,
      // Joined, or lost: what came in between is only in the database.
      () => setChanges((count) => count + 1),
    );
  }, [conversationId]);

  useEffect(() => {
    if (!conversationId) return;
    let cancelled = false;
    void createClient()
      .from("conversation_ads")
      .select("id, wamid, album, is_post, is_video, reference, headline, body, source_url, image_path, occurred_at")
      .eq("conversation_id", conversationId)
      .order("occurred_at")
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) console.error("Failed to fetch the ads of the chat:", error);
        else setState({ id: conversationId, ads: data });
      });
    return () => {
      cancelled = true;
    };
  }, [conversationId, resyncToken, changes]);

  return useMemo(
    () => adsByMessage(state.id === conversationId ? state.ads : [], messages, hasOlder),
    [state, conversationId, messages, hasOlder],
  );
}
