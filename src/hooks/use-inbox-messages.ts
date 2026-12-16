'use client';

import { useCallback, useLayoutEffect, useSyncExternalStore } from 'react';
import type { InboxStore } from '@/lib/inbox/store';

/** The open thread, read from the store that outlives the inbox screen. */
export function useInboxMessages(
  store: InboxStore,
  conversationId: string | null
) {
  useLayoutEffect(() => store.openThread(conversationId), [store, conversationId]);
  const read = () => store.thread(conversationId);
  const thread = useSyncExternalStore(store.subscribe, read, read);
  const onDraftChange = useCallback(
    (draft: string) => {
      if (conversationId) store.setDraft(conversationId, draft);
    },
    [store, conversationId]
  );
  return {
    messages: thread.messages,
    messagesLoaded: thread.loaded,
    draft: thread.draft,
    onMessagesLoaded: store.setMessages,
    onNewMessage: store.addMessage,
    onUpdateMessage: store.updateMessage,
    onMessagesAcknowledged: store.acknowledgeMessages,
    onDraftChange,
    readingPositions: store.readingPositions,
  };
}
