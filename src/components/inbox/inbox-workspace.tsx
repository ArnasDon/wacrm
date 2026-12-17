"use client";

import { useState, useCallback, useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { createClient } from "@/lib/supabase/client";
import {
  looksLikeConversationId,
  resolveConversation,
} from "@/lib/inbox/resolve-conversation";
import type { InboxStore } from "@/lib/inbox/store";
import type { UnreadState } from "@/lib/inbox/unread";
import { INBOX_SNAPSHOT_EVENT } from "@/lib/inbox/read-queue";
import { chatIdFromPath, closeChat, leaveChat, openChat } from "@/lib/inbox/navigation";
import { toast } from "sonner";
import type { Conversation, ConversationStatus } from "@/types";
import { useInboxReadQueue } from "./inbox-read-provider";
import { useInboxSlice } from "./inbox-data-provider";
import { useInboxMessages } from "@/hooks/use-inbox-messages";
import { ConversationList } from "@/components/inbox/conversation-list";
import { MessageThread } from "@/components/inbox/message-thread";
import { ContactSidebar } from "@/components/inbox/contact-sidebar";
import { DeleteConversationDialog } from "./delete-conversation-dialog";
import { useOnline } from "./use-online";
import { useCan } from "@/hooks/use-can";
import { AlertTriangle, WifiOff } from "lucide-react";
import { cn } from "@/lib/utils";

// Remembers the agent's show/hide choice for the desktop contact panel
// across reloads and sessions (device-scoped, like the theme prefs).
const CONTACT_PANEL_STORAGE_KEY = "wacrm:inbox:contact-panel-open";

// Owned by the static /inbox layout, above the dynamic route identity. The
// data lives in `store`, above the routes, so it outlives this screen.
export function InboxWorkspace({ store }: { store: InboxStore }) {
  const t = useTranslations("Inbox.page");
  const readQueue = useInboxReadQueue();
  /**
   * The open conversation, taken from the URL rather than held only in
   * state. The URL is the source of truth: back/forward, a refresh and
   * a pasted link all go through this one value.
   *
   * Read from the path, not from the route params: opening a chat changes
   * the URL without a navigation (see navigation.ts), and only the path
   * follows that.
   */
  const routeConvId = chatIdFromPath(usePathname());
  const online = useOnline();

  const conversations = useInboxSlice(store, (state) => state.conversations);
  const loaded = useInboxSlice(store, (state) => state.loaded);
  const resyncToken = useInboxSlice(store, (state) => state.resyncToken);
  const isConnected = useInboxSlice(store, (state) => state.realtimeConnected);
  const whatsappConnected = useInboxSlice(store, (state) => state.whatsappConnected);

  const activeConversation = routeConvId
    ? (conversations.find((c) => c.id === routeConvId) ?? null)
    : null;
  const activeContact = activeConversation?.contact ?? null;

  /**
   * Derived, never stored.
   *
   * Holding the open conversation in state as well as in the URL meant
   * two sources of truth that had to be kept in step by hand — which is
   * why every realtime patch below had to be written twice, once into
   * `conversations` and once into `activeConversation`. Deriving it
   * removes that duplication and, more importantly, makes back/forward
   * work for free: the browser changes the URL, and the selection
   * follows.
   */
  const {
    messages,
    messagesLoaded,
    hasOlder,
    olderUnread,
    lastCustomerAt,
    onMessagesLoaded: handleMessagesLoaded,
    onOlderMessages,
    onNewMessage: handleNewMessage,
    onUpdateMessage: handleUpdateMessage,
    onRemoveMessage,
    draft,
    onDraftChange,
    readingPositions,
  } = useInboxMessages(store, routeConvId);
  const visibleHistory = useRef({
    id: routeConvId,
    messages,
    olderUnread,
    loaded: messagesLoaded,
  });
  useEffect(() => {
    visibleHistory.current = {
      id: routeConvId,
      messages,
      olderUnread,
      loaded: messagesLoaded,
    };
  });

  /**
   * Whether the desktop contact sidebar (tags / deals / notes) is shown.
   * Defaults to `true`. Reading storage here is safe: the store only exists
   * in the browser, so this component is never part of a server render.
   */
  const [contactPanelOpen, setContactPanelOpen] = useState(() => {
    try {
      return localStorage.getItem(CONTACT_PANEL_STORAGE_KEY) !== "false";
    } catch {
      // localStorage can throw in private-browsing / sandboxed contexts.
      return true;
    }
  });

  const handleToggleContactPanel = useCallback(() => {
    setContactPanelOpen((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(CONTACT_PANEL_STORAGE_KEY, String(next));
      } catch {
        // Persistence is best-effort; ignore storage failures.
      }
      return next;
    });
  }, []);

  // A conversation is gone: this tab deleted it, or another member did.
  useEffect(
    () =>
      store.onDeleted((conversationId, own) => {
        if (routeConvId !== conversationId) return;
        // Someone else deleted the thread the user was reading. Say so
        // rather than silently emptying the pane.
        if (!own) toast.error(t("conversationDeleted"));
        leaveChat();
      }),
    [store, routeConvId, t],
  );

  /**
   * Resolve a conversation id that is not in the loaded list.
   *
   * The list is paginated and filtered, so a perfectly valid deep link
   * often points at a conversation that simply is not in it. Fetch that
   * one row and, if the user may see it, splice it in. If they may not,
   * send them back to the list WITH an explanation — the old behaviour
   * was an empty pane and no clue why.
   *
   * `resolvedIdRef` keeps this to one attempt per id, so a failed
   * lookup does not retry on every re-render.
   */
  const resolvedIdRef = useRef<string | null>(null);
  const [lookupErrorId, setLookupErrorId] = useState<string | null>(null);
  useEffect(() => {
    if (!routeConvId || !loaded) return;
    if (activeConversation?.id === routeConvId) return;
    if (resolvedIdRef.current === routeConvId) return;
    resolvedIdRef.current = routeConvId;

    // A hand-edited URL never reaches the database: PostgREST would
    // reject a non-uuid with a cast error, which reads as a transport
    // failure and would keep the user waiting on a thread that cannot
    // load.
    if (!looksLikeConversationId(routeConvId)) {
      toast.error(t("conversationUnavailable"));
      leaveChat();
      return;
    }

    let cancelled = false;
    void (async () => {
      const result = await resolveConversation(createClient(), routeConvId);
      if (cancelled) return;

      if (result.status === "ok") {
        setLookupErrorId(null);
        store.addConversation(result.conversation);
        return;
      }

      if (result.status === "unauthenticated") {
        // The session is going. Leave the outcome to the auth layer:
        // redirecting here would send the user to /inbox first, and the
        // `?next=` written on the way to /login would then point at the
        // list instead of the conversation they were reading.
        resolvedIdRef.current = null;
        return;
      }

      if (result.status === "error") {
        // Do NOT redirect. The lookup failed, which says nothing about
        // whether the conversation exists — throwing the user out here
        // would repeat the mistake P0-BUG-03 fixed for sign-outs.
        // Allow a retry by clearing the guard.
        console.error("[inbox] conversation lookup failed:", result.message);
        setLookupErrorId(routeConvId);
        resolvedIdRef.current = null;
        return;
      }

      // Deleted, or belonging to another account. RLS makes those
      // indistinguishable on purpose — see resolve-conversation.ts.
      toast.error(t("conversationUnavailable"));
      leaveChat();
    })();

    return () => {
      cancelled = true;
      if (resolvedIdRef.current === routeConvId) resolvedIdRef.current = null;
    };
  }, [
    routeConvId,
    loaded,
    activeConversation?.id,
    store,
    t,
    resyncToken,
  ]);

  // The shared unread total knows about messages this thread never received:
  // Realtime can drop events. Read the thread again when that happens.
  useEffect(() => {
    let gapTimer: ReturnType<typeof setTimeout> | undefined;
    const snapshot = (event: Event) => {
      const rows = (event as CustomEvent<UnreadState[]>).detail;
      const byId = new Map(rows.map((row) => [row.id, row]));
      clearTimeout(gapTimer);
      gapTimer = setTimeout(() => {
        if (document.visibilityState !== "visible" || !navigator.onLine) return;
        const history = visibleHistory.current;
        const current = history.id ? byId.get(history.id) : undefined;
        if (
          history.loaded &&
          history.messages
            .filter((message) => message.sender_type === "customer")
            .every((message) => typeof message.inbox_unread === "boolean") &&
          current &&
          current.unread_count >
            history.messages.filter((message) => message.inbox_unread).length +
              history.olderUnread.length
        ) {
          store.resyncThread();
        }
      }, 250);
    };
    window.addEventListener(INBOX_SNAPSHOT_EVENT, snapshot);
    return () => {
      clearTimeout(gapTimer);
      window.removeEventListener(INBOX_SNAPSHOT_EVENT, snapshot);
    };
  }, [store]);

  /**
   * Manual refresh trigger for the thread-header refresh button.
   * Same path as a reconnect, plus the full list.
   */
  const handleManualRefresh = useCallback(() => {
    setLookupErrorId(null);
    readQueue?.retry();
    store.resync("full");
  }, [readQueue, store]);

  const focusThread = useRef(false);
  const handleSelectConversation = useCallback(
    (conv: Conversation, byKeyboard = false) => {
      // Re-clicking the open conversation would push a duplicate history
      // entry, so Back would appear to do nothing once per extra click.
      if (routeConvId === conv.id) return;
      focusThread.current = byKeyboard;
      // A new history entry per chat — this is the fix for defect C. Every
      // selection used to overwrite the same one, so after opening a few
      // conversations the stack still held only whatever preceded /inbox.
      // Pressing Back therefore left the inbox entirely and landed on the
      // dashboard.
      openChat(conv.id, routeConvId === null);
    },
    [routeConvId],
  );
  // Opened with the keyboard, the focus goes along: otherwise the rest of
  // the list stands between the chat and who wants to read it.
  useEffect(() => {
    if (!routeConvId || !focusThread.current) return;
    focusThread.current = false;
    document.querySelector<HTMLElement>('[data-testid="message-thread"]')?.focus();
  }, [routeConvId]);

  const handleStatusChange = useCallback(
    (conversationId: string, status: ConversationStatus, snoozedUntil?: string | null) => {
      store.patchConversation(conversationId, (c) => ({ ...c, status, snoozed_until: snoozedUntil ?? null }));
    },
    [store],
  );

  const handleAssignChange = useCallback(
    (conversationId: string, assignedAgentId: string | null, aiDisabled?: boolean) => {
      store.patchConversation(conversationId, (c) => ({
        ...c,
        assigned_agent_id: assignedAgentId ?? undefined,
        ...(aiDisabled === undefined ? {} : { ai_autoreply_disabled: aiDisabled }),
      }));
    },
    [store],
  );

  const canDelete = useCan("delete-conversation");
  const [pendingDelete, setPendingDelete] = useState<Conversation | null>(null);

  // On mobile (<lg) we show a SINGLE pane — either the list or the
  // thread — rather than cramming both side-by-side. Selecting a
  // conversation slides the thread in; the thread's back button pops
  // it back to the list. On lg+ both panes render side-by-side as
  // before, unchanged.
  const hasActiveConv = !!routeConvId;
  // The phone's two panes replay their entrance each time they are shown.
  // The list only slides back from a chat, not when arriving from a tab.
  const [openedChat, setOpenedChat] = useState(hasActiveConv);
  if (hasActiveConv && !openedChat) setOpenedChat(true);

  return (
    <div
      data-realtime-connected={isConnected}
      className="flex h-full min-h-0 flex-col overflow-hidden"
    >
      {/* WhatsApp connection banner — in the flex column, not absolute,
          so it pushes the panels down instead of overlapping them. */}
      {whatsappConnected === false && (
        <div className="border-warning/30 bg-warning/10 text-warning flex shrink-0 items-center justify-center gap-2 border-b px-4 py-2 short:landscape:max-lg:hidden">
          <AlertTriangle aria-hidden className="size-4 shrink-0" />
          <p className="text-xs">{t("whatsappNotConnected")}</p>
        </div>
      )}
      {/* Always mounted, so that going offline is announced. */}
      <div role="status" className="shrink-0">
        {!online && (
          <p className="bg-muted text-foreground flex items-center justify-center gap-2 border-b px-4 py-1.5 text-xs">
            <WifiOff aria-hidden className="size-4 shrink-0" />
            {t("offline")}
          </p>
        )}
      </div>

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left panel: Conversation list.
            Hidden on mobile when a conversation is selected so the
            thread can occupy the full width. Always visible on lg+. */}
        <div
          className={cn(
            "flex h-full min-w-0 flex-1 lg:flex-none",
            hasActiveConv ? "hidden lg:flex" : "flex",
            openedChat && "max-lg:motion-back",
          )}
        >
          <ConversationList
            store={store}
            conversations={conversations}
            activeConversationId={activeConversation?.id ?? null}
            onSelect={handleSelectConversation}
            onRequestDelete={canDelete ? setPendingDelete : undefined}
          />
        </div>

        {/* Center panel: Message thread.
            Hidden on mobile when no conversation is selected so the
            list can occupy the full width. Always visible on lg+
            (shows its own empty-state if no thread is picked yet).

            `min-w-0` is load-bearing: without it, a single wide piece
            of content inside the thread (long quote preview, very
            long URL in a message body) forces the flex child past
            its share and pushes the contact-sidebar panel off-screen
            on the right. Issue #165. */}
        <div
          className={cn(
            "flex h-full min-w-0 flex-1 max-lg:motion-forward lg:flex",
            hasActiveConv ? "flex" : "hidden lg:flex",
          )}
        >
          <MessageThread
            initialLookupError={lookupErrorId === routeConvId && !!routeConvId}
            requestedConversationId={routeConvId}
            draft={draft}
            onDraftChange={onDraftChange}
            readingPositions={readingPositions}
            conversation={activeConversation}
            contact={activeContact}
            messages={messages}
            messagesLoaded={messagesLoaded}
            hasOlder={hasOlder}
            olderUnread={olderUnread}
            lastCustomerAt={lastCustomerAt}
            onMessagesLoaded={handleMessagesLoaded}
            onOlderMessages={onOlderMessages}
            onNewMessage={handleNewMessage}
            onUpdateMessage={handleUpdateMessage}
            onRemoveMessage={onRemoveMessage}
            onStatusChange={handleStatusChange}
            onAssignChange={handleAssignChange}
            onBack={closeChat}
            onDelete={canDelete && activeConversation ? () => setPendingDelete(activeConversation) : undefined}
            resyncToken={resyncToken}
            onRefresh={handleManualRefresh}
            contactPanelOpen={contactPanelOpen}
            onToggleContactPanel={handleToggleContactPanel}
          />
        </div>

        {/* Three panels need xl width. At lg the contact panel would leave
            only ~34px for typing; retain list + thread until xl. */}
        {contactPanelOpen && (
          <div className="hidden xl:block">
            <ContactSidebar
              contact={activeContact}
              conversationId={activeConversation?.id ?? null}
            />
          </div>
        )}
      </div>
      <DeleteConversationDialog
        conversation={pendingDelete}
        onClose={() => setPendingDelete(null)}
        onDeleted={(id) => store.removeConversation(id, true)}
      />
    </div>
  );
}
