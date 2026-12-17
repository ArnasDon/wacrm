"use client";

import { useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import type { Message, Conversation } from "@/types";
import { subscribeAccountChannel } from "@/lib/inbox/account-channel";
import { subscribeInboxChannel } from "@/lib/inbox/realtime";

interface RealtimeEvent<T> {
  eventType: "INSERT" | "UPDATE" | "DELETE";
  new: T;
  old: Partial<T>;
}

interface UseRealtimeOptions {
  /** The open chat: the only one whose messages are followed one by one. The
   *  others say what they need (preview, unread) in their own row. */
  conversationId: string | null;
  onMessageEvent?: (event: RealtimeEvent<Message>) => void;
  onConversationEvent?: (event: RealtimeEvent<Conversation>) => void;
  /** The messages of the open chat stopped arriving for a while. */
  onMessageGap?: () => void;
  enabled?: boolean;
}

export function useRealtime({
  conversationId,
  onMessageEvent,
  onConversationEvent,
  onMessageGap,
  enabled = true,
}: UseRealtimeOptions) {
  const { user, accountId } = useAuth();
  const userId = user?.id;
  const [accountReady, setAccountReady] = useState(false);
  const [readyThread, setReadyThread] = useState<string | null>(null);

  // Store latest callbacks in refs to avoid re-subscribing when the
  // parent re-renders with fresh closures. Assigned inside an effect
  // so the mutation doesn't happen during render (React 19's refs
  // rule) — subscribers only read `.current` inside async Realtime
  // callbacks, which always run after the render that updates it.
  const onMessageRef = useRef(onMessageEvent);
  const onConversationRef = useRef(onConversationEvent);
  const onGapRef = useRef(onMessageGap);
  useEffect(() => {
    onMessageRef.current = onMessageEvent;
    onConversationRef.current = onConversationEvent;
    onGapRef.current = onMessageGap;
  });

  useEffect(() => {
    if (!enabled || !userId || !accountId) return;
    const stop = subscribeAccountChannel(createClient(), { userId, accountId }, {
      conversation: (payload) =>
        onConversationRef.current?.(payload as unknown as RealtimeEvent<Conversation>),
      connected: setAccountReady,
    });
    return () => {
      stop();
      setAccountReady(false);
    };
  }, [enabled, userId, accountId]);

  useEffect(() => {
    if (!enabled || !conversationId) return;
    // The first join closes no gap of its own: the chat row tells when the
    // thread is missing something (InboxStore.checkThread).
    let joined = false;
    const filter = `conversation_id=eq.${conversationId}`;
    const stop = subscribeInboxChannel(
      createClient(),
      `thread:${conversationId}`,
      (channel) => {
        for (const event of ["INSERT", "UPDATE"] as const)
          channel = channel.on(
            "postgres_changes",
            { event, schema: "public", table: "messages", filter } as { event: "INSERT"; schema: "public"; table: "messages"; filter: string },
            (payload) =>
              onMessageRef.current?.(payload as unknown as RealtimeEvent<Message>),
          );
        return channel;
      },
      (ready) => {
        setReadyThread(ready ? conversationId : null);
        if (ready && joined) onGapRef.current?.();
        joined ||= ready;
      },
      () => {},
    );
    return () => {
      stop();
      setReadyThread(null);
    };
  }, [enabled, conversationId]);

  return {
    isConnected:
      enabled && accountReady && (!conversationId || readyThread === conversationId),
  };
}
