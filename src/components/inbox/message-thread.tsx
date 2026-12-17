"use client";

import {
  useState,
  useEffect,
  useCallback,
  useMemo,
  type RefObject,
} from "react";
import { createClient } from "@/lib/supabase/client";
import { CallActions } from "@/components/calls/call-actions";
import { ContactAvatar, contactInitials } from "./contact-avatar";
import { MobileChatSheets, type ChatOwner, type ChatSheet } from "./mobile-chat-sheets";
import { MobileContactProfile } from "./mobile-contact-profile";
import { useAiAutoReply } from "@/hooks/use-ai-auto-reply";
import { useContactDeal } from "@/hooks/use-contact-deal";
import { useMediaQuery } from "@/hooks/use-media-query";
import { SnoozeDialog } from "./snooze-dialog";
import { useWorkspacePermissions } from "@/hooks/use-workspace-permissions";
import { useAuth } from "@/hooks/use-auth";
import { usePresence } from "@/hooks/use-presence";
import { useMessageSync } from "@/hooks/use-message-sync";
import { ThreadSkeleton } from "./thread-skeleton";
import type { ReadingPosition } from "@/hooks/use-message-scroll";
import { usePresentedInboxMessages } from "@/hooks/use-presented-inbox-messages";
import { useMessageScroll } from "@/hooks/use-message-scroll";
import { PresenceDot } from "@/components/presence/presence-dot";
import { presenceLabel } from "@/lib/presence";
import { hasMinRole } from "@/lib/auth/roles";
import { cn } from "@/lib/utils";
import type {
  Conversation,
  Message,
  MessageReaction,
  Contact,
  ContactNote,
  ConversationStatus,
  MessageTemplate,
  Profile,
  InteractiveMessagePayload,
} from "@/types";
import {
  MessageSquare,
  ChevronDown,
  UserPlus,
  Check,
  Clock,
  ArrowLeft,
  RefreshCw,
  PanelRightOpen,
  PanelRightClose,
  CircleCheck,
  MoreHorizontal,
  Bot,
  StickyNote,
  UserRound,
  Zap,
} from "lucide-react";
import { format, isToday, isYesterday, differenceInHours } from "date-fns";
import type { Locale } from "date-fns/locale";
import { useLocale, useTranslations } from "next-intl";
import { dateFnsLocale } from "@/lib/i18n/date-locale";
import { Badge } from "@/components/ui/badge";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { MessageBubble } from "./message-bubble";
import { MessageActions } from "./message-actions";
import {
  MessageComposer,
  CHAT_MEDIA_BUCKET,
  type SendMediaPayload,
} from "./message-composer";
import { deleteAccountMedia } from "@/lib/storage/upload-media";
import { TemplatePicker } from "./template-picker";
import { AiThreadBanner } from "./ai-thread-banner";
import { buildReplyPreview } from "./reply-quote";
import { toast } from "sonner";

const NO_NOTES: ContactNote[] = [];

interface ReplyDraft {
  id: string;
  authorLabel: string;
  preview: string;
}

function renderTemplateBody(body: string, params: string[]): string {
  return body.replace(/\{\{(\d+)\}\}/g, (_, raw) => {
    const idx = Number(raw) - 1;
    return params[idx] ?? `{{${raw}}}`;
  });
}

interface MessageThreadProps {
  initialLookupError?: boolean;
  requestedConversationId?: string | null;
  draft?: string;
  onDraftChange?: (text: string) => void;
  readingPositions?: RefObject<Map<string, ReadingPosition>>;
  conversation: Conversation | null;
  contact: Contact | null;
  messages: Message[];
  messagesLoaded: boolean;
  onMessagesLoaded: (
    conversationId: string,
    messages: Message[],
    baseline: Message[],
  ) => void;
  onNewMessage: (message: Message) => void;
  onUpdateMessage: (
    id: string,
    updates: Partial<Message>,
    conversationId?: string,
  ) => void;
  onStatusChange: (conversationId: string, status: ConversationStatus, snoozedUntil?: string | null) => void;
  onAssignChange: (
    conversationId: string,
    assignedAgentId: string | null,
    /** Set when the change also paused or resumed the AI on this thread. */
    aiDisabled?: boolean,
  ) => void;
  /**
   * On mobile, the thread is shown full-screen with the conversation list
   * hidden. This callback lets the page deselect the active conversation
   * and reveal the list again. Rendered as a back-arrow in the header on
   * mobile only.
   */
  onBack?: () => void;
  /** Only for who may delete conversations. */
  onDelete?: () => void;
  /**
   * Increment to force the messages + reactions fetch effects to refire.
   * Parent bumps this on realtime reconnect / tab visibility → visible
   * so the open thread catches up on any events sent while the WS was
   * disconnected or the tab was throttled. Optional so existing callers
   * keep working.
   */
  resyncToken?: number;
  /**
   * Fired by the manual-refresh button in the thread header. The parent
   * typically bumps the same `resyncToken` it controls — this gives the
   * user a way to force a refetch when they suspect realtime missed an
   * event (or they're impatient). Optional so existing callers keep
   * working; the button is only rendered when this is provided.
   */
  onRefresh?: () => void;
  /**
   * Desktop-only contact-panel toggle. The page owns the open/closed
   * state (it's the one that renders the sidebar), so the thread just
   * reflects it and asks the page to flip it. Both optional so existing
   * callers keep working; the toggle button only renders when
   * `onToggleContactPanel` is wired up.
   */
  contactPanelOpen?: boolean;
  onToggleContactPanel?: () => void;
}

function formatDateSeparator(
  dateStr: string,
  t: ReturnType<typeof useTranslations>,
  locale: Locale,
): string {
  const date = new Date(dateStr);
  if (isToday(date)) return t("today");
  if (isYesterday(date)) return t("yesterday");
  // `PPP` is the localized long-date token: "10 de agosto de 2026" in
  // Spanish, "August 10th, 2026" in English. A literal "MMMM d, yyyy"
  // is English word order no matter which locale is active.
  return format(date, "PPP", { locale });
}

type TimelineItem = { at: string; message: Message } | { at: string; note: ContactNote };

/**
 * Messages by day with the contact's internal notes slotted in by time.
 * Message order is never changed: realtime and optimistic rows arrive
 * already ordered.
 */
function groupTimelineByDate(messages: Message[], notes: ContactNote[]) {
  const groups: { day: string; date: string; items: TimelineItem[]; notesOnly: boolean }[] = [];
  const push = (item: TimelineItem) => {
    const day = format(new Date(item.at), "yyyy-MM-dd");
    let group = groups.at(-1);
    if (group?.day !== day) {
      group = { day, date: item.at, items: [], notesOnly: true };
      groups.push(group);
    }
    group.items.push(item);
    if ("message" in item) group.notesOnly = false;
  };
  let next = 0;
  for (const message of messages) {
    while (next < notes.length && new Date(notes[next].created_at) < new Date(message.created_at)) {
      push({ at: notes[next].created_at, note: notes[next] });
      next += 1;
    }
    push({ at: message.created_at, message });
  }
  for (const note of notes.slice(next)) push({ at: note.created_at, note });
  return groups;
}

const STATUS_OPTIONS: {
  label: string;
  value: ConversationStatus;
  color: string;
}[] = [
  { label: "Open", value: "open", color: "text-primary" },
  { label: "Pending", value: "pending", color: "text-amber-400" },
  { label: "Closed", value: "closed", color: "text-muted-foreground" },
];

/**
 * WhatsApp-style doodle background applied to the chat area (both the
 * active thread and the empty state). The SVG tile lives at
 * `/public/inbox-doodle.svg`; the slate-950 colour sits underneath so
 * the doodles read as a subtle pattern rather than a stark grid.
 *
 * Defined once at module scope so the two render paths can't drift —
 * if we ever switch the asset, both spots update together.
 */
const DOODLE_BG_CLASSES =
  "bg-background bg-[url('/inbox-doodle.svg')] bg-repeat";

export function MessageThread({
  conversation: resolvedConversation,
  requestedConversationId,
  initialLookupError = false,
  draft,
  onDraftChange,
  readingPositions,
  contact,
  messages,
  messagesLoaded: threadLoaded,
  onMessagesLoaded,
  onNewMessage,
  onUpdateMessage,
  onStatusChange,
  onAssignChange,
  onBack,
  onDelete,
  resyncToken = 0,
  onRefresh,
  contactPanelOpen,
  onToggleContactPanel,
}: MessageThreadProps) {
  const t = useTranslations("Inbox.messageThread");
  const dateLocale = dateFnsLocale(useLocale());
  const tTimer = useTranslations("Inbox.sessionTimer");
  const tQuote = useTranslations("Inbox.replyQuote");

  const { user, accountId } = useAuth();
  const { can } = useWorkspacePermissions();
  const canWrite = can("conversations.write");
  const canViewContact = can("contacts.read");
  const mobile = useTranslations("Mobile");
  const [snoozeOpen, setSnoozeOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [sheet, setSheet] = useState<ChatSheet>(null);
  const isMobile = useMediaQuery("(max-width: 63.99rem)");
  const aiAvailable = useAiAutoReply(accountId);
  const canReadPipeline = can("pipeline.read");
  const contactDeal = useContactDeal(contact?.id, isMobile && canReadPipeline);
  const { getPresence, getRow, now } = usePresence();
  const hasSelection = !!(resolvedConversation || requestedConversationId);
  const conversation = useMemo(
    () =>
      resolvedConversation ??
      ({
        id: requestedConversationId ?? "",
        status: "open",
        unread_count: 0,
      } as Conversation),
    [resolvedConversation, requestedConversationId],
  );
  const conversationId = hasSelection ? conversation.id : undefined;
  const messagesLoaded = threadLoaded && !!resolvedConversation;
  const updateCurrentMessage = useCallback(
    (id: string, updates: Partial<Message>) => {
      onUpdateMessage(id, updates, conversationId);
    },
    [onUpdateMessage, conversationId],
  );
  const {
    syncing,
    error: loadError,
    retry,
  } = useMessageSync(conversationId, messages, onMessagesLoaded, resyncToken);
  const { scrollRef, onScroll, followOwnSend } = useMessageScroll(
    conversationId,
    messages,
    messagesLoaded,
    readingPositions,
  );
  usePresentedInboxMessages(
    conversationId,
    messages,
    messagesLoaded,
    scrollRef,
  );
  const handleOwnMessage = useCallback(
    (message: Message) => {
      followOwnSend();
      onNewMessage(message);
    },
    [followOwnSend, onNewMessage],
  );
  const [templateModalOpen, setTemplateModalOpen] = useState(false);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [reactionState, setReactionState] = useState<{
    id?: string;
    generation: number;
    rows: MessageReaction[];
  }>({ id: conversationId, generation: 0, rows: [] });
  const reactions = reactionState.rows;
  const reactionGeneration = reactionState.generation;
  const setReactions = useCallback(
    (
      value:
        MessageReaction[] | ((rows: MessageReaction[]) => MessageReaction[]),
    ) => {
      setReactionState((current) =>
        current.id !== conversationId ||
        current.generation !== reactionGeneration
          ? current
          : {
              ...current,
              rows: typeof value === "function" ? value(current.rows) : value,
            },
      );
    },
    [conversationId, reactionGeneration],
  );
  const handleRefreshClick = useCallback(() => {
    if (syncing) return;
    if (onRefresh) onRefresh();
    else retry();
  }, [syncing, onRefresh, retry]);
  const [replyTo, setReplyTo] = useState<ReplyDraft | null>(null);
  const [localConversationId, setLocalConversationId] =
    useState(conversationId);
  if (localConversationId !== conversationId) {
    setLocalConversationId(conversationId);
    setReplyTo(null);
    setTemplateModalOpen(false);
    setReactionState((previous) => ({
      id: conversationId,
      rows: [],
      generation: previous.generation + 1,
    }));
  }

  // Profiles are bounded by RLS to rows the current user is allowed to
  // see — today that's just the current user, but the dropdown keeps the
  // shape ready for shared-team workspaces without a refactor.
  useEffect(() => {
    let cancelled = false;
    const supabase = createClient();
    supabase
      .from("profiles")
      .select("*")
      .order("full_name")
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) {
          console.error("Failed to fetch profiles:", error);
          return;
        }
        setProfiles((data as Profile[]) ?? []);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Internal notes shown inline on mobile, where the composer writes them.
  const notesFor = isMobile && canViewContact ? contact?.id : undefined;
  const [noteState, setNoteState] = useState<{ contactId?: string; rows: ContactNote[] }>({ rows: [] });
  const notes = noteState.contactId === notesFor ? noteState.rows : NO_NOTES;
  useEffect(() => {
    if (!notesFor) return;
    let cancelled = false;
    createClient()
      .from("contact_notes")
      .select("*")
      .eq("contact_id", notesFor)
      .order("created_at", { ascending: true })
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) console.error("Failed to fetch contact notes:", error.message);
        else setNoteState({ contactId: notesFor, rows: (data as ContactNote[]) ?? [] });
      });
    return () => {
      cancelled = true;
    };
    // The profile can add notes too, so closing it refreshes the thread.
  }, [notesFor, resyncToken, profileOpen]);

  const handleSaveNote = useCallback(
    async (text: string) => {
      if (!contact || !accountId || !user?.id) return false;
      const { data, error } = await createClient()
        .from("contact_notes")
        .insert({ contact_id: contact.id, account_id: accountId, user_id: user.id, note_text: text })
        .select()
        .single();
      if (error || !data) {
        toast.error(mobile("noteError"));
        return false;
      }
      setNoteState((current) => ({
        contactId: contact.id,
        rows: current.contactId === contact.id ? [...current.rows, data as ContactNote] : [data as ContactNote],
      }));
      requestAnimationFrame(() => {
        const thread = scrollRef.current;
        if (thread) thread.scrollTop = thread.scrollHeight;
      });
      return true;
    },
    [contact, accountId, user?.id, mobile, scrollRef],
  );

  // 24-hour session timer
  const sessionInfo = useMemo(() => {
    if (!messages.length) return { expired: false, remaining: "" };

    // Find last customer message
    const lastCustomerMsg = [...messages]
      .reverse()
      .find((m) => m.sender_type === "customer");

    if (!lastCustomerMsg)
      return { expired: true, remaining: "No customer messages" };

    const hoursSince = differenceInHours(
      new Date(),
      new Date(lastCustomerMsg.created_at),
    );
    const expired = hoursSince >= 24;

    if (expired) {
      return { expired: true, remaining: tTimer("expired") };
    }

    const hoursLeft = 24 - hoursSince;
    const remaining =
      hoursLeft >= 1
        ? tTimer("xhRemaining", { hours: Math.floor(hoursLeft) })
        : tTimer("xmRemaining", { minutes: Math.floor(hoursLeft * 60) });

    return { expired, remaining };
  }, [messages, tTimer]);

  // Reactions fetch — pulls the current state from the DB. Kept separate
  // from the channel subscription below so a `resyncToken` bump just
  // refetches the rows without also tearing down and rebuilding the
  // realtime channel.
  useEffect(() => {
    if (!conversationId) {
      setReactions([]);
      return;
    }
    const supabase = createClient();
    let cancelled = false;

    (async () => {
      const { data, error } = await supabase
        .from("message_reactions")
        .select("*")
        .eq("conversation_id", conversationId);
      if (cancelled) return;
      if (error) {
        console.error("Failed to fetch reactions:", error);
        return;
      }
      setReactions((data as MessageReaction[]) ?? []);
    })();

    return () => {
      cancelled = true;
    };
  }, [conversationId, resyncToken, setReactions]);

  // Reactions realtime subscription per conversation. Subscribing here
  // (not at the page level) keeps the channel scoped to the visible
  // conversation and avoids cross-conversation chatter on a busy inbox.
  useEffect(() => {
    if (!conversationId) return;
    const supabase = createClient();

    const channel = supabase
      .channel(`reactions:${conversationId}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "message_reactions",
          filter: `conversation_id=eq.${conversationId}`,
        },
        (payload) => {
          const row = payload.new as MessageReaction;
          setReactions((prev) => {
            if (prev.some((r) => r.id === row.id)) return prev;
            // Swap any matching optimistic temp row for the real one so
            // the pill doesn't double up after a successful POST.
            const tempIdx = prev.findIndex(
              (r) =>
                r.id.startsWith("temp-") &&
                r.message_id === row.message_id &&
                r.actor_type === row.actor_type &&
                r.actor_id === row.actor_id,
            );
            if (tempIdx >= 0) {
              const copy = prev.slice();
              copy[tempIdx] = row;
              return copy;
            }
            return [...prev, row];
          });
        },
      )
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "message_reactions",
          filter: `conversation_id=eq.${conversationId}`,
        },
        (payload) => {
          const row = payload.new as MessageReaction;
          setReactions((prev) => prev.map((r) => (r.id === row.id ? row : r)));
        },
      )
      .on(
        "postgres_changes",
        {
          event: "DELETE",
          schema: "public",
          table: "message_reactions",
          filter: `conversation_id=eq.${conversationId}`,
        },
        (payload) => {
          const old = payload.old as Partial<MessageReaction>;
          if (!old?.id) return;
          setReactions((prev) => prev.filter((r) => r.id !== old.id));
        },
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [conversationId, setReactions]);

  const handleSend = useCallback(
    async (text: string, replyToId?: string) => {
      if (!hasSelection || !messagesLoaded) return;

      const tempId = `temp-${crypto.randomUUID()}`;

      // Optimistic update — shows the message immediately with "sending" status
      const optimisticMsg: Message = {
        id: tempId,
        conversation_id: conversation.id,
        sender_type: "agent",
        content_type: "text",
        content_text: text,
        status: "sending",
        created_at: new Date().toISOString(),
        reply_to_message_id: replyToId,
      };
      handleOwnMessage(optimisticMsg);
      setReplyTo(null);

      try {
        const res = await fetch("/api/whatsapp/send", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            conversation_id: conversation.id,
            message_type: "text",
            content_text: text,
            reply_to_message_id: replyToId,
          }),
        });

        const payload = await res.json().catch(() => ({}));

        if (!res.ok) {
          const reason = payload?.error || `HTTP ${res.status}`;
          console.error("Failed to send message:", reason);
          toast.error(`Failed to send: ${reason}`);
          // Mark the optimistic bubble as failed so the user sees what happened
          updateCurrentMessage(tempId, { status: "failed" });
          return;
        }

        // Success — the realtime INSERT event will replace the temp bubble
        // with the real DB row. If realtime hasn't arrived yet, at least
        // flip status to 'sent' so the UI stops showing "sending".
        updateCurrentMessage(tempId, {
          status: "sent",
          id:
            typeof payload.message_id === "string"
              ? payload.message_id
              : tempId,
        });
      } catch (err) {
        console.error("Failed to send message:", err);
        const reason = err instanceof Error ? err.message : "network error";
        toast.error(`Failed to send: ${reason}`);
        updateCurrentMessage(tempId, { status: "failed" });
      }
    },
    [
      hasSelection,
      messagesLoaded,
      conversation,
      handleOwnMessage,
      updateCurrentMessage,
    ],
  );

  const handleSendMedia = useCallback(
    async (payload: SendMediaPayload) => {
      if (!hasSelection || !messagesLoaded) return;

      // Documents show their filename in our own bubble (and to the
      // recipient as the Meta caption when no caption was typed); other
      // kinds use the caption as-is. Audio carries no caption.
      const contentText =
        payload.kind === "document"
          ? payload.caption || payload.filename || "Document"
          : payload.caption;

      const tempId = `temp-${crypto.randomUUID()}`;
      const optimisticMsg: Message = {
        id: tempId,
        conversation_id: conversation.id,
        sender_type: "agent",
        content_type: payload.kind,
        content_text: contentText,
        media_url: payload.mediaUrl,
        status: "sending",
        created_at: new Date().toISOString(),
        reply_to_message_id: payload.replyToId,
      };
      handleOwnMessage(optimisticMsg);
      setReplyTo(null);

      try {
        const res = await fetch("/api/whatsapp/send", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            conversation_id: conversation.id,
            message_type: payload.kind,
            media_url: payload.mediaUrl,
            content_text: contentText,
            filename: payload.filename,
            reply_to_message_id: payload.replyToId,
          }),
        });

        const data = await res.json().catch(() => ({}));

        if (!res.ok) {
          const reason = data?.error || `HTTP ${res.status}`;
          console.error("Failed to send media:", reason);
          toast.error(`Failed to send: ${reason}`);
          updateCurrentMessage(tempId, { status: "failed" });
          // The upload never reached the recipient — GC the orphaned
          // object rather than leaving it in the public bucket forever.
          // A 504 is not that: Meta may have accepted it and still be
          // about to fetch the link.
          if (res.status !== 504) {
            void deleteAccountMedia(CHAT_MEDIA_BUCKET, payload.path).catch(
              () => {},
            );
          }
          return;
        }

        updateCurrentMessage(tempId, {
          status: "sent",
          id: typeof data.message_id === "string" ? data.message_id : tempId,
        });
      } catch (err) {
        console.error("Failed to send media:", err);
        const reason = err instanceof Error ? err.message : "network error";
        toast.error(`Failed to send: ${reason}`);
        updateCurrentMessage(tempId, { status: "failed" });
        void deleteAccountMedia(CHAT_MEDIA_BUCKET, payload.path).catch(
          () => {},
        );
      }
    },
    [
      hasSelection,
      messagesLoaded,
      conversation,
      handleOwnMessage,
      updateCurrentMessage,
    ],
  );

  const handleSendInteractive = useCallback(
    async (payload: InteractiveMessagePayload, replyToId?: string) => {
      if (!hasSelection || !messagesLoaded) return;

      const tempId = `temp-${crypto.randomUUID()}`;
      // Optimistic bubble — renders the buttons/list immediately via the
      // interactive_payload, same as the persisted row will.
      const optimisticMsg: Message = {
        id: tempId,
        conversation_id: conversation.id,
        sender_type: "agent",
        content_type: "interactive",
        content_text: payload.body,
        interactive_payload: payload,
        status: "sending",
        created_at: new Date().toISOString(),
        reply_to_message_id: replyToId,
      };
      handleOwnMessage(optimisticMsg);

      try {
        const res = await fetch("/api/whatsapp/send", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            conversation_id: conversation.id,
            message_type: "interactive",
            interactive_payload: payload,
            reply_to_message_id: replyToId,
          }),
        });

        const data = await res.json().catch(() => ({}));

        if (!res.ok) {
          const reason = data?.error || `HTTP ${res.status}`;
          console.error("Failed to send interactive message:", reason);
          toast.error(`Failed to send: ${reason}`);
          updateCurrentMessage(tempId, { status: "failed" });
          return;
        }

        updateCurrentMessage(tempId, {
          status: "sent",
          id: typeof data.message_id === "string" ? data.message_id : tempId,
        });
      } catch (err) {
        console.error("Failed to send interactive message:", err);
        const reason = err instanceof Error ? err.message : "network error";
        toast.error(`Failed to send: ${reason}`);
        updateCurrentMessage(tempId, { status: "failed" });
      }
    },
    [
      hasSelection,
      messagesLoaded,
      conversation,
      handleOwnMessage,
      updateCurrentMessage,
    ],
  );

  const handleStatusChange = useCallback(
    async (status: ConversationStatus) => {
      if (!canWrite || !hasSelection || !messagesLoaded || !accountId) return;
      try {
        const { data, error } = await createClient().from("conversations")
          .update({ status, snoozed_until: null }).eq("id", conversation.id).eq("account_id", accountId)
          .select("id").maybeSingle();
        if (error || !data) throw new Error("Could not update conversation");
        onStatusChange(conversation.id, status);
      } catch {
        toast.error(mobile("statusError"));
      }
    },
    [canWrite, hasSelection, messagesLoaded, accountId, conversation, onStatusChange, mobile],
  );

  const handleOpenTemplates = useCallback(() => {
    if (messagesLoaded) setTemplateModalOpen(true);
  }, [messagesLoaded]);

  const handleSendTemplate = useCallback(
    async (
      template: MessageTemplate,
      values: {
        body: string[];
        headerText?: string;
        buttonParams?: Record<number, string>;
      },
    ) => {
      if (!hasSelection || !messagesLoaded) return;

      const renderedBody = renderTemplateBody(template.body_text, values.body);
      const tempId = `temp-${crypto.randomUUID()}`;

      const optimisticMsg: Message = {
        id: tempId,
        conversation_id: conversation.id,
        sender_type: "agent",
        content_type: "template",
        content_text: renderedBody,
        template_name: template.name,
        status: "sending",
        created_at: new Date().toISOString(),
      };
      handleOwnMessage(optimisticMsg);

      try {
        const res = await fetch("/api/whatsapp/send", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            conversation_id: conversation.id,
            message_type: "template",
            template_name: template.name,
            template_language: template.language,
            // Structured params drive the new send-builder path
            // (header media + URL button substitution). Body values
            // are mirrored under both shapes so the route can fall
            // back if the template row isn't found locally.
            template_message_params: {
              body: values.body,
              headerText: values.headerText,
              buttonParams: values.buttonParams,
            },
            template_params: values.body,
            content_text: renderedBody,
          }),
        });

        const payload = await res.json().catch(() => ({}));

        if (!res.ok) {
          const reason = payload?.error || `HTTP ${res.status}`;
          console.error("Failed to send template:", reason);
          toast.error(`Failed to send template: ${reason}`);
          updateCurrentMessage(tempId, { status: "failed" });
          return;
        }

        updateCurrentMessage(tempId, {
          status: "sent",
          id:
            typeof payload.message_id === "string"
              ? payload.message_id
              : tempId,
        });
      } catch (err) {
        console.error("Failed to send template:", err);
        const reason = err instanceof Error ? err.message : "network error";
        toast.error(`Failed to send template: ${reason}`);
        updateCurrentMessage(tempId, { status: "failed" });
      }
    },
    [
      hasSelection,
      messagesLoaded,
      conversation,
      handleOwnMessage,
      updateCurrentMessage,
    ],
  );

  // Build a quick id → Message map so reply quotes can be rendered without
  // an extra fetch — the thread already holds the full conversation.
  const messagesById = useMemo(() => {
    const map = new Map<string, Message>();
    for (const m of messages) map.set(m.id, m);
    return map;
  }, [messages]);

  // Bucket reactions by their target message_id for O(1) per-bubble lookup.
  const reactionsByMessageId = useMemo(() => {
    const map = new Map<string, MessageReaction[]>();
    for (const r of reactions) {
      const bucket = map.get(r.message_id);
      if (bucket) bucket.push(r);
      else map.set(r.message_id, [r]);
    }
    return map;
  }, [reactions]);

  const contactDisplayName = contact?.name || contact?.phone || "Customer";

  // Author label for a quoted message: "You" when we sent the parent,
  // contact name when the customer sent it.
  const authorLabelFor = useCallback(
    (m: Message): string => {
      const isAgentMsg = m.sender_type === "agent" || m.sender_type === "bot";
      return isAgentMsg ? "You" : contactDisplayName;
    },
    [contactDisplayName],
  );

  const handleStartReply = useCallback(
    (msg: Message) => {
      setReplyTo({
        id: msg.id,
        authorLabel: authorLabelFor(msg),
        preview: buildReplyPreview(msg, tQuote),
      });
    },
    [authorLabelFor, tQuote],
  );

  // Single reaction-set primitive. emoji === "" removes; otherwise adds/swaps.
  // The "toggle" semantic (pill click) is computed at the call site where the
  // current reactions for the bubble are already in scope — keeps this
  // function dependency-free w.r.t. the reaction list.
  const postReaction = useCallback(
    async (messageId: string, emoji: string) => {
      if (!user?.id || !conversation) {
        console.warn("[reactions] missing user or conversation");
        return;
      }
      if (messageId.startsWith("temp-")) {
        toast.error("Wait for the message to finish sending");
        return;
      }

      const convId = conversation.id;
      const userId = user.id;
      let snapshot: MessageReaction[] = [];

      // Functional updater — captures the freshest reactions list, never a
      // stale closure. Snapshot stored for rollback on POST failure.
      setReactions((prev) => {
        snapshot = prev;
        const own = prev.find(
          (r) =>
            r.message_id === messageId &&
            r.actor_type === "agent" &&
            r.actor_id === userId,
        );
        if (emoji === "") return own ? prev.filter((r) => r !== own) : prev;
        if (own) return prev.map((r) => (r === own ? { ...own, emoji } : r));
        return [
          ...prev,
          {
            id: `temp-${crypto.randomUUID()}`,
            message_id: messageId,
            conversation_id: convId,
            actor_type: "agent",
            actor_id: userId,
            emoji,
            created_at: new Date().toISOString(),
          },
        ];
      });

      try {
        const res = await fetch("/api/whatsapp/react", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ message_id: messageId, emoji }),
        });
        if (!res.ok) {
          const payload = await res.json().catch(() => ({}));
          throw new Error(payload?.error || `HTTP ${res.status}`);
        }
      } catch (err) {
        const reason = err instanceof Error ? err.message : "network error";
        toast.error(`Reaction failed: ${reason}`);
        setReactions(snapshot);
      }
    },
    [conversation, user?.id, setReactions],
  );

  const handleAssignChange = useCallback(
    async (agentId: string | null): Promise<boolean> => {
      if (!canWrite || !hasSelection || !messagesLoaded || !accountId) return false;
      const response = await fetch(`/api/conversations/${conversation.id}/assignment`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ assignedAgentId: agentId }),
      }).catch(() => null);
      if (!response?.ok) {
        toast.error(mobile("assignmentError"));
        return false;
      }

      onAssignChange(conversation.id, agentId);
      return true;
    },
    [canWrite, hasSelection, messagesLoaded, accountId, conversation, onAssignChange, mobile],
  );

  /** Pause or resume the AI here through the same endpoint as its banner. */
  const setAiPaused = useCallback(
    async (paused: boolean): Promise<boolean> => {
      const response = await fetch(`/api/ai/autoreply/${conversation.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ paused }),
      }).catch(() => null);
      if (!response?.ok) toast.error(mobile("assignmentError"));
      return response?.ok ?? false;
    },
    [conversation.id, mobile],
  );

  const aiDisabled = conversation.ai_autoreply_disabled ?? false;
  const handleOwnerChange = useCallback(
    async (next: ChatOwner) => {
      if (!canWrite || !messagesLoaded) return;
      let saved: boolean;
      if (next.kind === "ai") {
        // Resuming also releases any assignee: the AI stands down while a
        // person owns the conversation.
        saved = await setAiPaused(false);
        if (saved) onAssignChange(conversation.id, null, false);
      } else if (next.kind === "agent") {
        saved = await handleAssignChange(next.userId);
      } else {
        // "Unassigned" must mean that nobody answers. Without the pause an
        // unassigned conversation goes straight back to the AI.
        saved = !aiAvailable || aiDisabled || (await setAiPaused(true));
        if (saved) {
          if (aiAvailable && !aiDisabled) onAssignChange(conversation.id, conversation.assigned_agent_id ?? null, true);
          saved = await handleAssignChange(null);
        }
      }
      if (saved) toast.success(mobile("assignmentUpdated"));
    },
    [canWrite, messagesLoaded, setAiPaused, onAssignChange, conversation, handleAssignChange, aiAvailable, aiDisabled, mobile],
  );

  const emptyState = (
    <div className="flex h-full flex-col items-center justify-center">
      <MessageSquare className="text-muted-foreground h-8 w-8" />
      <h3 className="text-muted-foreground mt-4 text-sm font-medium">
        {t("selectConversation")}
      </h3>
      <p className="text-muted-foreground mt-1 text-xs">
        {t("selectConversationHint")}
      </p>
    </div>
  );

  const displayName =
    contact?.name || contact?.phone || t("loadingConversation");
  const timeline = groupTimelineByDate(messages, notes);
  const currentStatus = STATUS_OPTIONS.find(
    (s) => s.value === conversation.status,
  );
  const assignedAgentId = conversation.assigned_agent_id ?? null;
  // Viewers cannot reply, so a chat is never handed to one.
  const assignable = profiles.filter((p) => p.account_role && hasMinRole(p.account_role, "agent"));
  const currentAssignee = profiles.find((p) => p.user_id === assignedAgentId);
  const assignLabel = assignedAgentId
    ? (currentAssignee?.full_name ?? t("assigned"))
    : t("assign");
  const owner: ChatOwner = assignedAgentId
    ? { kind: "agent", userId: assignedAgentId }
    : aiAvailable && !aiDisabled
      ? { kind: "ai" }
      : { kind: "none" };
  const ownerLabel =
    owner.kind === "agent"
      ? owner.userId === user?.id
        ? mobile("me")
        : (currentAssignee?.full_name ?? t("assigned"))
      : mobile(owner.kind === "ai" ? "aiAssistant" : "unassigned");
  const OwnerIcon = owner.kind === "ai" ? Bot : UserRound;

  /** Small avatar next to each bubble: who wrote it. */
  const messageAvatar = (message: Message) => {
    if (message.content_type === "call") return undefined;
    if (message.sender_type === "customer")
      return <ContactAvatar contact={contact} name={displayName} channel={false} className="size-6 text-[9px]" />;
    return (
      <span aria-hidden className="bg-primary-soft text-primary grid size-6 shrink-0 place-items-center rounded-full text-[9px] font-bold">
        {message.sender_type === "bot" || message.ai_generated ? <Bot className="size-4" /> : contactInitials(profiles.find((p) => p.user_id === message.sender_id)?.full_name ?? mobile("me"))}
      </span>
    );
  };

  return (
    // `min-w-0` is load-bearing: the page already puts min-w-0 on the
    // thread's flex *wrapper* (issue #165), but this root keeps the
    // default `min-width: auto`, so a single wide message (long unbroken
    // URL/word) expands the whole thread past its flex share and the chat
    // paints on top of the contact sidebar at lg+ — outgoing bubbles get
    // clipped and the hover toolbar overlaps the Tags panel. Letting the
    // root shrink lets the bubbles' break-words / max-w caps apply.
    // Issue #257.
    <div className={cn("flex min-h-0 min-w-0 flex-1 flex-col max-lg:bg-none! max-lg:bg-background", DOODLE_BG_CLASSES)}>
      {/* Header — solid card surface sits on top of the doodle so the
          name/avatar/dropdowns stay legible. */}
      {hasSelection && (
        <div className="border-border bg-background flex min-h-12 shrink-0 flex-wrap items-center justify-between gap-2 border-b px-3 py-1 sm:px-4 lg:h-16 lg:flex-nowrap lg:bg-card lg:py-3">
          <div className="flex min-w-0 items-center gap-2 sm:gap-3 max-lg:flex-1">
            {/* Back-to-list button — mobile only. Hidden on lg+ where the
              conversation list is always visible next to the thread. */}
            {onBack && (
              <button
                type="button"
                onClick={onBack}
                aria-label={t("backToConversations")}
                className="text-muted-foreground hover:bg-muted hover:text-foreground flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-md lg:hidden"
              >
                <ArrowLeft className="h-5 w-5" />
              </button>
            )}
            <div className="relative flex min-w-0 items-center gap-2 sm:gap-3">
              <div className="bg-muted text-foreground flex size-9 shrink-0 items-center justify-center rounded-full text-sm font-medium max-lg:hidden">
                {displayName.charAt(0).toUpperCase()}
              </div>
              <ContactAvatar contact={contact} name={displayName} channel={false} className="size-[34px] text-[11px] lg:hidden" />
              <div className="min-w-0">
                <h2 className="text-foreground truncate text-sm font-semibold">{displayName}</h2>
                <p className="text-muted-foreground truncate text-xs max-lg:hidden">{contact?.phone ?? "\u00a0"}</p>
                <p className="text-muted-foreground flex items-center gap-1 text-[10px] lg:hidden"><span className="text-emerald-600">●</span> WhatsApp</p>
              </div>
              {canViewContact && contact && <button type="button" onClick={() => setProfileOpen(true)} aria-label={mobile("contactProfile")} className="absolute inset-0 rounded-md lg:hidden" />}
            </div>
            {/* Keep the contact name visible on phones and compact desktop
                panels; the timer fits on tablets and wider desktops. */}
            <Badge
              variant="outline"
              className={cn(
                "border-border ml-1 hidden gap-1 text-[10px] sm:ml-2 sm:inline-flex lg:hidden 2xl:inline-flex",
                sessionInfo.expired ? "text-red-400" : "text-primary",
              )}
            >
              <Clock className="h-3 w-3" />
              {sessionInfo.remaining}
            </Badge>
          </div>

          {(canWrite || canReadPipeline) && contact && (
            <button type="button" disabled={!messagesLoaded} aria-label={mobile("quickActions")} onClick={() => setSheet("quick")}
              className="text-muted-foreground grid size-9 shrink-0 place-items-center disabled:opacity-40 lg:hidden"><Zap className="size-5" /></button>
          )}
          <CallActions conversationId={conversation.id} contactId={contact?.id ?? null} />
          {canWrite && (
            <button type="button" disabled={!messagesLoaded} aria-label={mobile(conversation.status === "closed" ? "reopen" : "resolve")}
              className={cn("grid size-9 shrink-0 place-items-center lg:hidden", conversation.status === "closed" ? "text-primary" : "text-muted-foreground")}
              onClick={() => void handleStatusChange(conversation.status === "closed" ? "open" : "closed")}><CircleCheck className="size-5" /></button>
          )}
          <button type="button" disabled={!messagesLoaded} aria-label={mobile("chatActions")} aria-haspopup="menu" onClick={() => setSheet("menu")}
            className="text-muted-foreground grid size-9 shrink-0 place-items-center disabled:opacity-40 lg:hidden"><MoreHorizontal className="size-5" /></button>
          <div className="flex items-center gap-2 max-lg:order-last max-lg:w-full max-lg:flex-row-reverse max-lg:justify-between max-lg:border-t max-lg:pt-1">
            {/* Contact-panel toggle — desktop only. The contact sidebar
              eats a chunk of horizontal width that crowds the thread on
              smaller laptops; this lets agents reclaim it when they just
              want to read and reply. Hidden on mobile, where the sidebar
              never renders as a permanent panel anyway. Issue #258. */}
            {onToggleContactPanel && (
              <button
                type="button"
                onClick={onToggleContactPanel}
                aria-label={
                  contactPanelOpen
                    ? t("hideContactPanel")
                    : t("showContactPanel")
                }
                title={contactPanelOpen ? t("hideContact") : t("showContact")}
                aria-pressed={contactPanelOpen}
                className={cn(
                  "hover:bg-muted hover:text-foreground hidden h-7 w-7 items-center justify-center rounded-md transition-colors xl:inline-flex",
                  contactPanelOpen ? "text-primary" : "text-muted-foreground",
                )}
              >
                {contactPanelOpen ? (
                  <PanelRightClose className="h-4 w-4" />
                ) : (
                  <PanelRightOpen className="h-4 w-4" />
                )}
              </button>
            )}

            {/* Manual refresh — forces a refetch of the messages + the
              conversation list (the parent bumps its resyncToken). Useful
              when realtime missed an event or the agent just wants to be
              sure nothing's stale. Only rendered when the parent wires
              up `onRefresh`. */}
            {onRefresh && (
              <button
                type="button"
                onClick={handleRefreshClick}
                disabled={syncing}
                aria-label={t("refreshConversation")}
                title={t("refresh")}
                className={cn(
                  "text-muted-foreground hover:bg-muted hover:text-foreground hidden lg:inline-flex h-7 w-7 items-center justify-center rounded-md transition-colors disabled:opacity-60",
                )}
              >
                <RefreshCw
                  className={cn("h-3.5 w-3.5", syncing && "animate-spin")}
                />
              </button>
            )}

            {/* Status dropdown */}
            <DropdownMenu>
              <DropdownMenuTrigger
                disabled={!messagesLoaded || !canWrite}
                className={cn(
                  "hover:bg-muted inline-flex h-7 items-center justify-center gap-1 rounded-md px-2 text-xs",
                  currentStatus?.color ?? "text-muted-foreground",
                )}
              >
                {conversation.snoozed_until ? mobile("statusSnoozed") : currentStatus
                  ? t(`status${currentStatus.label}`)
                  : t("status")}
                <ChevronDown className="h-3 w-3" />
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="end"
                className="border-border bg-popover"
              >
                {canWrite && messagesLoaded && <DropdownMenuItem onClick={() => setSnoozeOpen(true)}>{mobile("snooze")}</DropdownMenuItem>}
                {STATUS_OPTIONS.map((opt) => (
                  <DropdownMenuItem
                    key={opt.value}
                    onClick={() => handleStatusChange(opt.value)}
                    className={cn("text-sm", opt.color)}
                  >
                    {t(`status${opt.label}`)}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>

            {/* Who answers — opens the assignment sheet on mobile. */}
            <button type="button" disabled={!messagesLoaded || !canWrite} aria-haspopup="menu" onClick={() => setSheet("assign")}
              className={cn("flex min-h-9 min-w-0 items-center gap-1.5 px-1 text-xs disabled:opacity-60 lg:hidden", owner.kind === "ai" ? "text-primary" : "text-muted-foreground")}>
              <OwnerIcon className="size-4 shrink-0" />
              <span className="truncate">{ownerLabel}</span>
              <ChevronDown className="size-3.5 shrink-0" />
            </button>

            {/* Assign dropdown */}
            <DropdownMenu>
              <DropdownMenuTrigger
                disabled={!messagesLoaded || !canWrite}
                className={cn(
                  "hover:bg-muted hidden h-7 items-center justify-center gap-1 rounded-md px-2 text-xs lg:inline-flex",
                  assignedAgentId ? "text-primary" : "text-muted-foreground",
                )}
              >
                <UserPlus className="h-3 w-3" />
                <span className="inline max-w-42 truncate lg:max-w-none">{assignLabel}</span>
                <ChevronDown className="h-3 w-3" />
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="end"
                className="border-border bg-popover"
              >
                {assignable.length === 0 ? (
                  <DropdownMenuItem
                    disabled
                    className="text-muted-foreground text-sm"
                  >
                    {t("noTeammates")}
                  </DropdownMenuItem>
                ) : (
                  assignable.map((p) => {
                    const isSelected = p.user_id === assignedAgentId;
                    const presence = getPresence(p.user_id);
                    return (
                      <DropdownMenuItem
                        key={p.id}
                        onClick={() => handleAssignChange(p.user_id)}
                        className={cn(
                          "text-sm",
                          isSelected
                            ? "text-primary"
                            : "text-popover-foreground",
                        )}
                      >
                        <PresenceDot
                          status={presence}
                          label={presenceLabel(
                            presence,
                            getRow(p.user_id)?.last_seen_at ?? null,
                            now,
                          )}
                          className="mr-2"
                        />
                        <span className="flex-1">
                          {p.full_name}
                          {p.user_id === user?.id ? t("me") : ""}
                        </span>
                        {isSelected && <Check className="ml-2 h-3 w-3" />}
                      </DropdownMenuItem>
                    );
                  })
                )}
                {assignedAgentId && (
                  <>
                    <DropdownMenuSeparator className="bg-border" />
                    <DropdownMenuItem
                      onClick={() => handleAssignChange(null)}
                      className="text-muted-foreground text-sm"
                    >
                      {t("unassign")}
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      )}

      {/* Messages Area */}
      {/* `data-testid` because a conversation's last message renders in
          two places at once — here as a bubble, and in the list as the
          preview line — so E2E assertions have to be able to say which
          one they mean. */}
      <div
        ref={scrollRef}
        onScroll={onScroll}
        style={{ overflowAnchor: "none" }}
        data-testid="message-thread"
        data-conversation-id={conversationId ?? ""}
        aria-busy={hasSelection && !messagesLoaded}
        className="min-h-0 flex-1 overflow-y-auto px-4 py-4"
      >
        {!hasSelection ? (
          emptyState
        ) : !messagesLoaded && (loadError || initialLookupError) ? (
          <div role="alert" className="flex flex-col items-center gap-3 py-12">
            <p className="text-muted-foreground text-sm">
              {t("loadMessagesError")}
            </p>
            <button
              type="button"
              onClick={handleRefreshClick}
              disabled={syncing}
              className="text-primary text-sm hover:underline"
            >
              {t("retryLoadMessages")}
            </button>
          </div>
        ) : !messagesLoaded ? (
          <ThreadSkeleton />
        ) : messages.length === 0 && notes.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-12">
            <p className="text-muted-foreground text-sm">
              {t("noMessagesYet")}
            </p>
            <p className="text-muted-foreground text-xs">
              {t("sendTemplateHint")}
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {conversation.created_at && (
              <p className="text-muted-foreground text-center text-[10.5px] lg:hidden">
                {mobile("conversationStarted", { date: format(new Date(conversation.created_at), "PP", { locale: dateLocale }) })}
              </p>
            )}
            {timeline.map((group) => (
              <div key={group.day} className={cn(group.notesOnly && "lg:hidden")}>
                {/* Date separator */}
                <div className="mb-4 flex items-center justify-center">
                  <span className="bg-muted text-muted-foreground rounded-full px-3 py-1 text-[10px] font-medium">
                    {formatDateSeparator(group.date, t, dateLocale)}
                  </span>
                </div>
                {/* Messages */}
                <div className="space-y-2">
                  {group.items.map((item) => {
                    if ("note" in item) return <InlineNote key={`note:${item.note.id}`} note={item.note} />;
                    const msg = item.message;
                    const parent = msg.reply_to_message_id
                      ? messagesById.get(msg.reply_to_message_id)
                      : null;
                    const reply = parent
                      ? {
                          authorLabel:
                            parent.sender_type === "agent" ||
                            parent.sender_type === "bot"
                              ? t("me")
                              : contact?.name || contact?.phone || "Unknown",
                          preview: buildReplyPreview(parent, tQuote),
                        }
                      : null;
                    const msgReactions = reactionsByMessageId.get(msg.id);
                    // Toggle is computed at the call site — `msgReactions`
                    // and `user?.id` are already in scope, no extra hook.
                    const handlePillToggle = (emoji: string) => {
                      const own = msgReactions?.find(
                        (r) =>
                          r.actor_type === "agent" && r.actor_id === user?.id,
                      );
                      const next = own?.emoji === emoji ? "" : emoji;
                      void postReaction(msg.id, next);
                    };
                    return (
                      <MessageActions
                        key={msg.id}
                        message={msg}
                        avatar={messageAvatar(msg)}
                        onReply={() => handleStartReply(msg)}
                        onReact={(emoji) => {
                          if (emoji) void postReaction(msg.id, emoji);
                        }}
                      >
                        <MessageBubble
                          message={msg}
                          reply={reply}
                          reactions={msgReactions}
                          currentUserId={user?.id}
                          onToggleReaction={handlePillToggle}
                        />
                      </MessageActions>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* AI auto-reply banner — take over an active bot, or resume it
          after a handoff. Renders nothing unless the account has
          auto-reply configured. */}
      {hasSelection && messagesLoaded && (
        <AiThreadBanner
          key={`ai:${conversation.id}`}
          conversationId={conversation.id}
          disabled={conversation.ai_autoreply_disabled ?? false}
          handoffSummary={conversation.ai_handoff_summary}
          assignedAgentId={assignedAgentId}
          currentUserId={user?.id}
          onChange={(patch) => {
            if ("assigned_agent_id" in patch) {
              onAssignChange(conversation.id, patch.assigned_agent_id ?? null, patch.ai_autoreply_disabled);
            } else {
              onAssignChange(conversation.id, assignedAgentId, patch.ai_autoreply_disabled);
            }
          }}
        />
      )}

      {/* Composer */}
      {hasSelection && (
        <MessageComposer
          key={`composer:${conversation.id}`}
          loading={!messagesLoaded}
          writeAllowed={canWrite}
          draftText={draft}
          onDraftChange={onDraftChange}
          conversationId={conversation.id}
          sessionExpired={sessionInfo.expired}
          onSend={handleSend}
          onSendMedia={handleSendMedia}
          onSendInteractive={handleSendInteractive}
          onOpenTemplates={handleOpenTemplates}
          onSaveNote={contact && canViewContact && can("contacts.write") ? handleSaveNote : undefined}
          replyTo={replyTo}
          onClearReply={() => setReplyTo(null)}
        />
      )}

      {snoozeOpen && accountId && (
        <SnoozeDialog conversationId={conversation.id} accountId={accountId} onClose={() => setSnoozeOpen(false)}
          onScheduled={(date) => onStatusChange(conversation.id, "pending", date)} />
      )}
      {hasSelection && (
        <MobileChatSheets
          sheet={sheet}
          onSheetChange={setSheet}
          status={conversation.status}
          snoozed={Boolean(conversation.snoozed_until)}
          owner={owner}
          profiles={assignable}
          currentUserId={user?.id}
          getPresence={getPresence}
          aiAvailable={aiAvailable}
          canWrite={canWrite}
          canViewContact={canViewContact && Boolean(contact)}
          canReadPipeline={canReadPipeline && Boolean(contact)}
          canMoveDeal={can("pipeline.write")}
          contactDeal={contactDeal}
          onAssign={(next) => void handleOwnerChange(next)}
          onSnooze={() => setSnoozeOpen(true)}
          onStatusChange={(next) => void handleStatusChange(next)}
          onViewContact={() => setProfileOpen(true)}
          onRefresh={onRefresh ? handleRefreshClick : undefined}
          refreshing={syncing}
          onDelete={onDelete}
        />
      )}
      {profileOpen && contact && canViewContact && (
        <MobileContactProfile
          open
          onOpenChange={setProfileOpen}
          contact={contact}
          conversation={conversation}
          ownerLabel={ownerLabel}
          stageLabel={canReadPipeline ? (contactDeal.deal?.stage?.name ?? (contactDeal.loaded ? mobile("noStage") : "")) : null}
          onAssign={canWrite ? () => setSheet("assign") : undefined}
          onChangeStage={() => setSheet("stage")}
          onMessage={canWrite ? () => {
            setProfileOpen(false);
            requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>("[data-composer-input]")?.focus());
          } : undefined}
        />
      )}
      <TemplatePicker
        open={templateModalOpen}
        onOpenChange={setTemplateModalOpen}
        onSelect={handleSendTemplate}
      />
    </div>
  );
}

/** A contact note in the mobile timeline. Styled apart from messages: it never left the team. */
function InlineNote({ note }: { note: ContactNote }) {
  const t = useTranslations("Mobile");
  return (
    <div data-testid="inline-note" className="rounded-lg border border-amber-500/40 bg-amber-500/15 px-3 py-2 text-sm lg:hidden">
      <p className="break-words whitespace-pre-wrap">{note.note_text}</p>
      <p className="text-muted-foreground mt-1 flex items-center justify-end gap-1 text-[10px]">
        <StickyNote className="size-3" /> {t("internalNote")} · {format(new Date(note.created_at), "HH:mm")}
      </p>
    </div>
  );
}
