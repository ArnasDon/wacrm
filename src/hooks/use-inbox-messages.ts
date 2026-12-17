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
  const readDraft = () => store.draft(conversationId);
  const draft = useSyncExternalStore(store.subscribe, readDraft, readDraft);
  const onDraftChange = useCallback(
    (draft: string) => {
      if (conversationId) store.setDraft(conversationId, draft);
    },
    [store, conversationId]
  );
  return {
    messages: thread.messages,
    messagesLoaded: thread.loaded,
    hasOlder: thread.hasOlder,
    olderUnread: thread.olderUnread,
    lastCustomerAt: thread.lastCustomerAt,
    draft,
    onMessagesLoaded: store.setMessages,
    onOlderMessages: store.addOlderMessages,
    onNewMessage: store.addMessage,
    onUpdateMessage: store.updateMessage,
    onRemoveMessage: store.removeMessage,
    onMessagesAcknowledged: store.acknowledgeMessages,
    onDraftChange,
    readingPositions: store.readingPositions,
  };
}
