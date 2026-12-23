"use client";

import { useEffect, useRef, useCallback, useState } from "react";
import { subscribeRealtimeTables } from "@/lib/realtime/client";
import type { Message, Conversation } from "@/types";

interface RealtimeEvent<T> {
  eventType: "INSERT" | "UPDATE" | "DELETE";
  new: T;
  old: Partial<T>;
}

interface UseRealtimeOptions {
  channelName: string;
  onMessageEvent?: (event: RealtimeEvent<Message>) => void;
  onConversationEvent?: (event: RealtimeEvent<Conversation>) => void;
  onReconnect?: () => void;
  enabled?: boolean;
}

export function useRealtime({
  channelName: _channelName,
  onMessageEvent,
  onConversationEvent,
  onReconnect,
  enabled = true,
}: UseRealtimeOptions) {
  void _channelName;
  const unsubscribeRef = useRef<(() => void) | null>(null);
  const [isConnected, setIsConnected] = useState(false);

  const onMessageRef = useRef(onMessageEvent);
  const onConversationRef = useRef(onConversationEvent);
  const onReconnectRef = useRef(onReconnect);
  useEffect(() => {
    onMessageRef.current = onMessageEvent;
    onConversationRef.current = onConversationEvent;
    onReconnectRef.current = onReconnect;
  });

  useEffect(() => {
    if (!enabled) return;

    const unsub = subscribeRealtimeTables(
      ["messages", "conversations"],
      (payload) => {
        if (payload.table === "messages") {
          onMessageRef.current?.({
            eventType: payload.eventType,
            new: payload.new as unknown as Message,
            old: payload.old as unknown as Partial<Message>,
          });
        } else if (payload.table === "conversations") {
          onConversationRef.current?.({
            eventType: payload.eventType,
            new: payload.new as unknown as Conversation,
            old: payload.old as unknown as Partial<Conversation>,
          });
        }
      },
      (connected, isReconnect) => {
        setIsConnected(connected);
        if (connected && isReconnect) {
          onReconnectRef.current?.();
        }
      },
    );

    unsubscribeRef.current = unsub;

    return () => {
      unsub();
      unsubscribeRef.current = null;
      setIsConnected(false);
    };
  }, [enabled]);

  const unsubscribe = useCallback(() => {
    if (unsubscribeRef.current) {
      unsubscribeRef.current();
      unsubscribeRef.current = null;
      setIsConnected(false);
    }
  }, []);

  return { isConnected, unsubscribe };
}
