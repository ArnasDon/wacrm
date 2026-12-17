"use client";

import { memo, useState, useEffect, useCallback, useMemo, useRef } from "react";
import { ContactForm } from "@/components/contacts/contact-form";
import { useWorkspacePermissions } from "@/hooks/use-workspace-permissions";
import { useAuth } from "@/hooks/use-auth";
import { useListPosition } from "@/hooks/use-list-position";
import { matchesContactFilters } from "@/lib/inbox/conversations";
import type { InboxQueue, InboxStore } from "@/lib/inbox/store";
import { useInboxSlice } from "./inbox-data-provider";
import { play } from "@/lib/motion";
import { cn } from "@/lib/utils";
import type { Conversation, ConversationStatus, Tag } from "@/types";
import {
  Search,
  ChevronDown,
  X,
  MoreVertical,
  Trash2,
  Menu, UserRoundPlus, ArrowDownUp, Bot, UserRound, ArrowDownLeft, ArrowUpRight,
  BriefcaseBusiness, ChevronRight, Inbox, Settings, Users,
} from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import Link from "next/link";
import { ActionSheet, SheetOptions } from "@/components/layout/mobile-sheet";
import { useBackToClose } from "@/lib/inbox/back-layers";
import { shortTimeAgo } from "@/lib/inbox/short-time";
import { ContactAvatar, contactInitials } from "./contact-avatar";
import { useLocale, useTranslations } from "next-intl";
import { dateFnsLocale } from "@/lib/i18n/date-locale";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ScrollArea } from "@/components/ui/scroll-area";

interface ConversationListProps {
  store: InboxStore;
  /** Newest first. */
  conversations: Conversation[];
  activeConversationId: string | null;
  onSelect: (conversation: Conversation, byKeyboard?: boolean) => void;
  /** Only for who may delete. Omitted, the menu is not rendered. */
  onRequestDelete?: (conversation: Conversation) => void;
}

const STATUS_COLORS: Record<ConversationStatus, string> = {
  open: "bg-primary",
  pending: "bg-warning",
  closed: "bg-muted-foreground",
};

const STATUS_LABELS = { open: "statusOpen", pending: "statusPending", closed: "statusClosed" } as const;

type InboxFilter = ConversationStatus | "all" | "unread" | "snoozed";
const QUEUES = ["all", "mine", "unassigned", "ai", "team"] as const satisfies readonly InboxQueue[];
const QUEUE_ICON = { all: Inbox, mine: UserRound, unassigned: UserRoundPlus, ai: Bot, team: Users } satisfies Record<InboxQueue, typeof Inbox>;
const PHONE_FILTERS: readonly InboxFilter[] = ["all", "open", "closed", "snoozed"];
const QUEUE_LINK = "flex min-h-12 items-center gap-3 border-b px-2 text-sm";

export const ConversationList = memo(function ConversationList({
  store,
  conversations,
  activeConversationId,
  onSelect,
  onRequestDelete,
}: ConversationListProps) {
  const t = useTranslations("Inbox.conversationList");
  const mobile = useTranslations("Mobile");
  const { can } = useWorkspacePermissions();
  const FILTER_OPTIONS: { label: string; value: InboxFilter }[] = useMemo(
    () => [
      { label: t("filterAll"), value: "all" },
      { label: t("filterUnread"), value: "unread" },
      { label: t("filterOpen"), value: "open" },
      { label: t("filterPending"), value: "pending" },
      { label: t("filterClosed"), value: "closed" },
      { label: mobile("snoozed"), value: "snoozed" },
    ],
    [t, mobile],
  );

  const { user, account } = useAuth();
  const nav = useTranslations("Sidebar");
  // Everything the agent set up here lives in the store, so it is still
  // there after visiting another screen.
  const view = useInboxSlice(store, (state) => state.view);
  const { search, filter, selectedTagIds, selectedCompany, queue, oldestFirst, unreplied } = view;
  const loaded = useInboxSlice(store, (state) => state.loaded);
  const complete = useInboxSlice(store, (state) => state.complete);
  const failed = useInboxSlice(store, (state) => state.failed);
  const agents = useInboxSlice(store, (state) => state.agents);
  const stages = useInboxSlice(store, (state) => state.stages);
  const tags = useInboxSlice(store, (state) => state.tags);
  const hasAi = useInboxSlice(store, (state) => state.hasAi);
  const { setView } = store;
  const [sortOpen, setSortOpen] = useState(false);
  const [queueOpen, setQueueOpen] = useState(false);
  const [contactOpen, setContactOpen] = useState(false);
  useBackToClose(queueOpen, () => setQueueOpen(false));
  const searchRef = useRef<HTMLInputElement>(null);
  const readPipeline = can("pipeline.read");
  // The relative times on screen age even when nothing else changes.
  const [minute, setMinute] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setMinute((n) => n + 1), 60_000);
    return () => clearInterval(timer);
  }, []);

  // Company options are derived from the loaded conversations — there's no
  // separate companies table, and only companies with a live conversation
  // are worth offering as an inbox filter.
  const companies = useMemo(() => {
    const set = new Set<string>();
    for (const c of conversations) {
      const co = c.contact?.company?.trim();
      if (co) set.add(co);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [conversations]);

  const tagsById = useMemo(() => {
    const m = new Map<string, Tag>();
    for (const t of tags) m.set(t.id, t);
    return m;
  }, [tags]);

  const filtered = useMemo(() => {
    let result = conversations;

    if (filter === "unread") {
      result = result.filter((c) => c.unread_count > 0);
    } else if (filter === "snoozed") {
      result = result.filter((c) => c.status === "pending" && c.snoozed_until);
    } else if (filter !== "all") {
      result = result.filter((c) => c.status === filter);
    }

    // Contact-based filters (tags via OR logic, exact company match).
    if (selectedTagIds.length > 0 || selectedCompany !== null) {
      result = result.filter((c) =>
        matchesContactFilters(c, {
          tagIds: selectedTagIds,
          company: selectedCompany,
        }),
      );
    }

    if (search.trim()) {
      const q = search.toLowerCase();
      result = result.filter((c) => {
        const name = c.contact?.name?.toLowerCase() ?? "";
        const phone = c.contact?.phone?.toLowerCase() ?? "";
        const lastMsg = c.last_message_text?.toLowerCase() ?? "";
        return name.includes(q) || phone.includes(q) || lastMsg.includes(q);
      });
    }

    return result;
  }, [conversations, filter, search, selectedTagIds, selectedCompany]);

  const inQueue = useCallback((c: Conversation, selected: InboxQueue) => {
    if (selected === "all") return true;
    if (selected === "mine") return c.assigned_agent_id === user?.id;
    if (selected === "unassigned") return !c.assigned_agent_id;
    if (selected === "ai") return hasAi && !c.assigned_agent_id && !c.ai_autoreply_disabled && c.status === "open";
    return Boolean(c.assigned_agent_id && c.assigned_agent_id !== user?.id);
  }, [hasAi, user?.id]);
  const queueCounts = useMemo(() => {
    const counts = { all: 0, mine: 0, unassigned: 0, ai: 0, team: 0 };
    for (const c of conversations)
      for (const option of QUEUES) if (inQueue(c, option)) counts[option] += 1;
    return counts;
  }, [conversations, inQueue]);
  const visibleConversations = useMemo(() => {
    let result = filtered.filter((c) => inQueue(c, queue) && (!unreplied || c.last_inbox_sender === "customer"));
    if (oldestFirst) result = result.toReversed();
    return result;
  }, [filtered, inQueue, oldestFirst, queue, unreplied]);

  const { viewportRef, onScroll, shown } = useListPosition(store, view, visibleConversations, activeConversationId);

  const toggleTag = (id: string) =>
    setView({
      selectedTagIds: selectedTagIds.includes(id)
        ? selectedTagIds.filter((t) => t !== id)
        : [...selectedTagIds, id],
    });
  const clearContactFilters = () => setView({ selectedTagIds: [], selectedCompany: null });

  const hasContactFilters =
    selectedTagIds.length > 0 || selectedCompany !== null;

  const activeFilter = FILTER_OPTIONS.find((o) => o.value === filter);
  // One chosen on a wide screen must not go on hiding chats unseen.
  const phoneFilters = PHONE_FILTERS.includes(filter) ? PHONE_FILTERS : [...PHONE_FILTERS, filter];

  return (
    // w-full on mobile so the list occupies the whole viewport when it's
    // the single pane showing; fixed 320px on desktop where it shares the
    // row with the thread + contact sidebar.
    <div className="border-border bg-background flex h-full w-full min-w-0 flex-col lg:bg-card lg:border-r lg:w-80">
      <header className="flex min-h-12 shrink-0 items-center px-2 lg:hidden">
        <button type="button" className="text-muted-foreground grid size-11 place-items-center" onClick={() => setQueueOpen(true)} aria-label={mobile("queues")}><Menu className="size-5" /></button>
        <h1 className="flex-1 text-lg font-semibold">{mobile(`queue.${queue}`)}</h1>
        <button type="button" className="text-muted-foreground grid size-11 place-items-center" onClick={() => searchRef.current?.focus()} aria-label={mobile("search")}><Search className="size-5" /></button>
        {can("contacts.write") && <button type="button" className="text-primary grid size-11 place-items-center" onClick={() => setContactOpen(true)} aria-label={mobile("newContact")}><UserRoundPlus className="size-5" /></button>}
        <button type="button" className={cn("grid size-11 place-items-center", oldestFirst ? "text-primary" : "text-muted-foreground")} onClick={() => setSortOpen(true)} aria-haspopup="menu" aria-label={mobile("sort")}><ArrowDownUp className="size-5" /></button>
      </header>
      {/* Search + Filter */}
      <div className="border-border space-y-2.5 p-3 pt-1 pb-2.5 short:landscape:max-lg:flex short:landscape:max-lg:items-center short:landscape:max-lg:gap-2 short:landscape:max-lg:space-y-0 short:landscape:max-lg:py-1 lg:space-y-2 lg:border-b lg:pt-3 lg:pb-3">
        <div className="relative short:landscape:max-lg:w-64 short:landscape:max-lg:shrink-0">
          <Search className="text-muted-foreground absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2" />
          <Input
            ref={searchRef}
            value={search}
            onChange={(e) => setView({ search: e.target.value })}
            placeholder={t("searchPlaceholder")}
            aria-label={t("searchPlaceholder")}
            // 16 px wherever there is a touch keyboard: iPhone zooms into less.
            className="bg-muted h-10 pl-9 text-base md:text-base lg:h-9 lg:pointer-fine:text-sm"
          />
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto lg:hidden">
          {phoneFilters.map((option) => (
            <button key={option} type="button" onClick={() => setView({ filter: option })} aria-pressed={filter === option}
              className={cn("min-h-9 shrink-0 rounded-md px-3 pointer-coarse:min-h-11 text-xs font-semibold", filter === option ? "bg-primary-soft text-primary" : "bg-muted text-muted-foreground")}>
              {FILTER_OPTIONS.find(({ value }) => value === option)?.label}
            </button>
          ))}
        </div>
        <div className="hidden flex-wrap items-center gap-1 lg:flex">
          <DropdownMenu>
            <DropdownMenuTrigger
              aria-label={`${mobile("queues")}: ${mobile(`queue.${queue}`)} ${queueCounts[queue]}`}
              className={cn("hover:bg-muted inline-flex h-7 items-center justify-center gap-1 rounded-md px-2 text-xs font-medium", queue === "all" ? "text-foreground" : "text-primary")}
            >
              {mobile(`queue.${queue}`)}{" "}
              <span className="text-muted-foreground font-normal">{queueCounts[queue]}</span>
              <ChevronDown aria-hidden className="h-3 w-3" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="border-border bg-popover w-52">
              <DropdownMenuRadioGroup value={queue} onValueChange={(value) => setView({ queue: value as InboxQueue })}>
                {QUEUES.map((option) => {
                  const QueueIcon = QUEUE_ICON[option];
                  return (
                    <DropdownMenuRadioItem key={option} value={option} closeOnClick className="text-sm">
                      <QueueIcon aria-hidden className="size-4" />
                      {mobile(`queue.${option}`)}
                      <span className="text-muted-foreground ml-auto text-xs">{queueCounts[option]}</span>
                    </DropdownMenuRadioItem>
                  );
                })}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
          <DropdownMenu>
            <DropdownMenuTrigger className="text-muted-foreground hover:text-foreground hover:bg-muted inline-flex h-7 items-center justify-center gap-1 rounded-md px-2 text-xs">
              {activeFilter?.label ?? t("filterAll")}
              <ChevronDown className="h-3 w-3" />
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="start"
              className="border-border bg-popover"
            >
              {FILTER_OPTIONS.map((opt) => (
                <DropdownMenuItem
                  key={opt.value}
                  onClick={() => setView({ filter: opt.value })}
                  className={cn(
                    "text-sm",
                    filter === opt.value
                      ? "text-primary"
                      : "text-popover-foreground",
                  )}
                >
                  {opt.label}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>

          {tags.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger
                className={cn(
                  "hover:bg-muted inline-flex h-7 items-center justify-center gap-1 rounded-md px-2 text-xs",
                  selectedTagIds.length > 0
                    ? "text-primary"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {t("tags")}
                {selectedTagIds.length > 0 && (
                  <span className="bg-primary text-primary-foreground flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-bold">
                    {selectedTagIds.length}
                  </span>
                )}
                <ChevronDown className="h-3 w-3" />
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="start"
                className="border-border bg-popover max-h-64 w-56"
              >
                {tags.map((t) => (
                  <DropdownMenuCheckboxItem
                    key={t.id}
                    checked={selectedTagIds.includes(t.id)}
                    onCheckedChange={() => toggleTag(t.id)}
                    className="text-popover-foreground text-sm"
                  >
                    <span className="flex items-center gap-2">
                      <span
                        className="h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: t.color }}
                      />
                      <span className="truncate">{t.name}</span>
                    </span>
                  </DropdownMenuCheckboxItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}

          {companies.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger
                className={cn(
                  "hover:bg-muted inline-flex h-7 max-w-40 items-center justify-center gap-1 rounded-md px-2 text-xs",
                  selectedCompany
                    ? "text-primary"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <span className="truncate">
                  {selectedCompany ?? t("company")}
                </span>
                <ChevronDown className="h-3 w-3 shrink-0" />
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="start"
                className="border-border bg-popover max-h-64 w-56"
              >
                <DropdownMenuItem
                  onClick={() => setView({ selectedCompany: null })}
                  className={cn(
                    "text-sm",
                    selectedCompany === null
                      ? "text-primary"
                      : "text-popover-foreground",
                  )}
                >
                  {t("allCompanies")}
                </DropdownMenuItem>
                {companies.map((co) => (
                  <DropdownMenuItem
                    key={co}
                    onClick={() => setView({ selectedCompany: co })}
                    className={cn(
                      "text-sm",
                      selectedCompany === co
                        ? "text-primary"
                        : "text-popover-foreground",
                    )}
                  >
                    <span className="truncate">{co}</span>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>

        {hasContactFilters && (
          <div className="flex flex-wrap items-center gap-1">
            {selectedTagIds.map((id) => {
              const tag = tagsById.get(id);
              return (
                <button
                  key={id}
                  onClick={() => toggleTag(id)}
                  className="bg-muted text-foreground hover:bg-muted/70 inline-flex min-h-6 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] pointer-coarse:min-h-11"
                >
                  <span
                    className="h-1.5 w-1.5 shrink-0 rounded-full"
                    style={{
                      backgroundColor: tag?.color ?? "var(--muted-foreground)",
                    }}
                  />
                  <span className="max-w-24 truncate">
                    {tag?.name ?? t("tags")}
                  </span>
                  <X className="h-3 w-3" />
                </button>
              );
            })}
            {selectedCompany && (
              <button
                onClick={() => setView({ selectedCompany: null })}
                className="bg-muted text-foreground hover:bg-muted/70 inline-flex min-h-6 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] pointer-coarse:min-h-11"
              >
                <span className="max-w-24 truncate">{selectedCompany}</span>
                <X className="h-3 w-3" />
              </button>
            )}
            <button
              onClick={clearContactFilters}
              className="text-muted-foreground hover:text-foreground min-h-6 px-1 text-[11px] pointer-coarse:min-h-11"
            >
              {t("clearAll")}
            </button>
          </div>
        )}
      </div>

      {/* Conversation Items.
          `min-h-0` is load-bearing: a flex child defaults to
          min-height:auto, so without it this ScrollArea grows to fit
          every conversation instead of shrinking to the remaining
          space — the list then overflows and gets clipped by the
          parent's overflow-hidden with no scrollbar (issue #229). */}
      <ScrollArea className="min-h-0 flex-1" viewportRef={viewportRef} onViewportScroll={onScroll}>
        {!loaded && failed ? (
          <div role="alert" className="flex flex-col items-center gap-3 px-4 py-12 text-center">
            <p className="text-muted-foreground text-sm">{t("loadFailed")}</p>
            <Button variant="outline" size="sm" onClick={() => void store.refresh("full")}>{t("retry")}</Button>
          </div>
        ) : !loaded || (!complete && visibleConversations.length === 0) ? (
          <div data-testid="conversation-list-loading" className="motion-late flex items-center justify-center py-12">
            <div className="border-primary h-5 w-5 animate-spin rounded-full border-2 border-t-transparent" />
          </div>
        ) : visibleConversations.length === 0 ? (
          <div className="px-4 py-12 text-center">
            <p className="text-muted-foreground text-sm">
              {t("noConversations")}
            </p>
          </div>
        ) : (
          // See the note on `message-thread`: the list preview and the
          // thread bubble carry the same text, so tests need to scope.
          <div className="flex flex-col max-lg:px-1.5 max-lg:pb-1.5" data-testid="conversation-list">
            {shown.map((conv) => (
              <ConversationItem
                key={conv.id}
                conversation={conv}
                isActive={conv.id === activeConversationId}
                onSelect={onSelect}
                onRequestDelete={onRequestDelete}
                agentName={conv.assigned_agent_id ? agents.get(conv.assigned_agent_id) || t("unknown") : undefined}
                stageLabel={readPipeline ? stages.get(conv.contact_id) : undefined}
                showAi={hasAi && !conv.assigned_agent_id && !conv.ai_autoreply_disabled}
                minute={minute}
              />
            ))}
          </div>
        )}
      </ScrollArea>

      <div className="text-muted-foreground flex min-h-10 shrink-0 items-center justify-between gap-2 border-t px-3 text-xs short:landscape:max-lg:hidden">
        <span className="min-w-0 truncate lg:hidden">{mobile(complete ? "conversationCount" : "conversationCountPartial", { count: visibleConversations.length })}</span>
        <button type="button" role="switch" aria-checked={unreplied} onClick={() => setView({ unreplied: !unreplied })} className={cn("flex min-h-10 shrink-0 items-center gap-2 pointer-coarse:min-h-11", unreplied && "text-foreground")}>
          <span className={cn("inline-flex h-4 w-7 items-center rounded-full p-0.5 transition-colors duration-150", unreplied ? "bg-control-on" : "bg-control")}><span className={cn("size-3 rounded-full bg-white transition-transform duration-150 motion-reduce:transition-none", unreplied && "translate-x-3")} /></span>
          {mobile("unreplied")}
        </button>
        <button type="button" aria-pressed={oldestFirst} title={mobile("sort")} onClick={() => setView({ oldestFirst: !oldestFirst })}
          className={cn("hover:bg-muted hidden h-7 shrink-0 items-center gap-1 rounded-md px-1.5 lg:flex", oldestFirst && "text-primary")}>
          <ArrowDownUp aria-hidden className="size-3.5" />{mobile(oldestFirst ? "oldest" : "newest")}
        </button>
      </div>
      <ActionSheet title={mobile("sort")} open={sortOpen} onOpenChange={setSortOpen}>
        <SheetOptions value={oldestFirst ? "oldest" : "newest"} onSelect={(value) => setView({ oldestFirst: value === "oldest" })}
          options={(["newest", "oldest"] as const).map((value) => ({ value, label: mobile(value), icon: ArrowDownUp }))} />
      </ActionSheet>
      <Dialog open={queueOpen} onOpenChange={setQueueOpen}>
        <DialogContent className="bg-background left-0 top-0 flex h-dvh w-[85vw] max-w-sm translate-x-0 translate-y-0 flex-col gap-0 overflow-y-auto rounded-none pr-4 pl-[max(1rem,env(safe-area-inset-left))] pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] shadow-[0_0_0_100vmax_rgb(16_19_27/0.35)] lg:hidden data-open:zoom-in-100 data-open:slide-in-from-left data-closed:zoom-out-100 data-closed:slide-out-to-left">
          <DialogHeader><DialogTitle className="truncate py-2 pr-8 text-[17px] font-semibold">{account?.brand_name || account?.name || "WACRM"}</DialogTitle></DialogHeader>
          <h2 className="text-muted-foreground mt-3 mb-1.5 text-[11px] font-semibold tracking-wide uppercase">{mobile("inboxes")}</h2>
          {QUEUES.map((option) => {
            const QueueIcon = QUEUE_ICON[option];
            return (
              <button key={option} type="button" aria-pressed={queue === option} onClick={() => { setView({ queue: option }); setQueueOpen(false); }}
                className={cn(QUEUE_LINK, "shrink-0 text-left", queue === option && "rounded-md border-transparent bg-primary-soft text-primary")}>
                <QueueIcon className={cn("size-5", queue === option ? "text-primary" : "text-muted-foreground")} />
                {mobile(`queue.${option}`)}
                <span className="text-muted-foreground ml-auto text-xs">{queueCounts[option]}</span>
              </button>
            );
          })}
          <h2 className="text-muted-foreground mt-5 mb-1.5 text-[11px] font-semibold tracking-wide uppercase">{mobile("shortcuts")}</h2>
          {[
            { href: "/contacts", label: nav("contacts"), icon: Users, visible: can("contacts.read") },
            { href: "/pipelines", label: nav("pipelines"), icon: BriefcaseBusiness, visible: readPipeline },
            { href: "/more", label: mobile("more"), icon: Settings, visible: true },
          ].filter((link) => link.visible).map(({ href, label, icon: LinkIcon }) => (
            <Link key={href} href={href} className={cn(QUEUE_LINK, "shrink-0")}>
              <LinkIcon className="text-muted-foreground size-5" /> {label}
              <ChevronRight aria-hidden className="text-muted-foreground ml-auto size-4" />
            </Link>
          ))}
        </DialogContent>
      </Dialog>
      {contactOpen && <ContactForm open={contactOpen} onOpenChange={setContactOpen} onSaved={() => setContactOpen(false)} />}
    </div>
  );
});

interface ConversationItemProps {
  conversation: Conversation;
  isActive: boolean;
  onSelect: (conversation: Conversation, byKeyboard?: boolean) => void;
  /** Owner-only. Omitted for everyone else, which hides the menu entirely. */
  onRequestDelete?: (conversation: Conversation) => void;
  /** Not read: a new value makes the relative time render again. */
  minute: number;
  showAi?: boolean;
  stageLabel?: string;
  agentName?: string;
}

const ConversationItem = memo(function ConversationItem({
  conversation,
  isActive,
  onSelect,
  onRequestDelete,
  stageLabel,
  agentName,
  showAi,
}: ConversationItemProps) {
  const t = useTranslations("Inbox.conversationList");
  const tCalls = useTranslations("Calls");
  const thread = useTranslations("Inbox.messageThread");
  const locale = useLocale();
  const contact = conversation.contact;
  const displayName = contact?.name || contact?.phone || (contact ? thread("noPhone") : t("unknown"));
  const initials = displayName.charAt(0).toUpperCase();

  const handleClick = useCallback((event: React.MouseEvent) => {
    // A click made with the keyboard counts no presses of the mouse.
    onSelect(conversation, event.detail === 0);
  }, [onSelect, conversation]);

  const timeAgo = conversation.last_message_at
    ? formatDistanceToNow(new Date(conversation.last_message_at), {
        addSuffix: false,
        locale: dateFnsLocale(locale),
      })
    : "";

  // Say which chat just changed, without moving the others around.
  const rowRef = useRef<HTMLButtonElement>(null);
  const shown = useRef({ at: conversation.last_message_at, unread: conversation.unread_count });
  useEffect(() => {
    const before = shown.current;
    shown.current = { at: conversation.last_message_at, unread: conversation.unread_count };
    if (before.at !== conversation.last_message_at)
      play(rowRef.current, [{ backgroundColor: "color-mix(in oklab, var(--primary) 18%, transparent)", offset: 0 }], 600);
    if (conversation.unread_count > before.unread)
      play(rowRef.current?.querySelector("[data-unread-count]"), [{ transform: "scale(1)" }, { transform: "scale(1.2)" }, { transform: "scale(1)" }], 150, true);
  }, [conversation.last_message_at, conversation.unread_count]);

  const lastMessagePreview = useMemo(() => {
    const text = conversation.last_message_text;
    if (!text) return t("noMessagesYet");
    if (text.startsWith("[call")) {
      const raw =
        text.startsWith("[") && text.endsWith("]") ? text.slice(1, -1) : text;
      const parts = raw.split(":");
      const outcome = parts[1];
      const durationSec = parts[2] ? parseInt(parts[2], 10) : 0;
      if (outcome === "missed") return tCalls("missedCall");
      if (outcome === "rejected") return tCalls("rejectedCall");
      if (outcome === "failed") return tCalls("failedCall");
      if (outcome === "accepted") {
        const mins = Math.floor(durationSec / 60);
        const secs = durationSec % 60;
        const formatted = `${mins}:${secs < 10 ? "0" : ""}${secs}`;
        return `${tCalls("acceptedCall")} · ${formatted}`;
      }
      return tCalls("call");
    }
    return text;
  }, [conversation.last_message_text, t, tCalls]);

  return (
    // The row itself is a <button>, so the menu trigger can't be nested
    // inside it — it sits as an absolutely-positioned sibling instead.
    <div className="group/item relative">
      <button
        ref={rowRef}
        onClick={handleClick}
        data-conversation-id={conversation.id}
        aria-current={isActive ? "true" : undefined}
        className={cn(
          "hover:bg-muted/50 active:bg-muted focus-visible:ring-ring flex w-full items-start outline-none focus-visible:ring-2 focus-visible:ring-inset gap-3 px-1.5 py-3 text-left transition-colors lg:px-3",
          "min-h-[82px] border-b border-border lg:min-h-0 lg:border-b-0",
          conversation.unread_count > 0 && "max-lg:mb-[3px] max-lg:rounded-lg max-lg:border-transparent max-lg:bg-primary-soft",
          isActive && "border-primary bg-muted/70 border-l-2",
          // Room for the menu button, which only desktop has.
          onRequestDelete && "lg:pr-9",
        )}
      >
        {/* Avatar */}
        <ContactAvatar contact={contact} name={displayName} className="lg:hidden" />
        <div className="bg-muted text-foreground flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-sm font-medium max-lg:hidden">
          {contact?.avatar_url ? (
            <img
              src={contact.avatar_url}
              alt={displayName}
              className="h-10 w-10 rounded-full object-cover"
            />
          ) : (
            initials
          )}
        </div>

        {/* Content */}
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <span className="text-foreground min-w-0 flex-1 truncate text-sm font-medium max-lg:text-[14.5px] max-lg:font-semibold">
              {displayName}
            </span>
            <span className="text-muted-foreground shrink-0 text-[10px]">
              <span className="max-lg:hidden">{timeAgo}</span>
              {conversation.last_message_at && <time dateTime={conversation.last_message_at} className="text-[11px] lg:hidden">{shortTimeAgo(new Date(conversation.last_message_at), locale)}</time>}
            </span>
          </div>
          <div className="mt-0.5 flex items-center justify-between gap-2">
            <p className="text-muted-foreground min-w-0 flex-1 truncate text-xs max-lg:text-[13px]">
              {conversation.last_inbox_sender === "customer"
                ? <ArrowDownLeft className="text-warning mr-0.5 inline size-3 lg:hidden" />
                : conversation.last_inbox_sender && <ArrowUpRight className="text-primary mr-0.5 inline size-3 lg:hidden" />}
              {lastMessagePreview}
            </p>
            <div className="flex shrink-0 items-center gap-1.5">
              {conversation.unread_count > 0 && (
                <span
                  data-unread-count={conversation.unread_count}
                  className="bg-primary text-primary-foreground flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-bold"
                >
                  {conversation.unread_count}
                </span>
              )}
              {/* Who has it. Phones show it on the line below. */}
              {agentName && (
                <span role="img" aria-label={t("assignedTo", { name: agentName })} title={t("assignedTo", { name: agentName })}
                  className="bg-primary-soft text-primary grid size-5 place-items-center rounded-full text-[9px] font-bold max-lg:hidden">
                  {contactInitials(agentName)}
                </span>
              )}
              <span
                className={cn(
                  "h-2 w-2 rounded-full",
                  STATUS_COLORS[conversation.status],
                )}
                role="img"
                data-status={conversation.status}
                aria-label={thread(STATUS_LABELS[conversation.status])}
                title={thread(STATUS_LABELS[conversation.status])}
              />
            </div>
          </div>
          <div className="mt-1.5 flex items-center justify-between lg:hidden">
            {(stageLabel || contact?.tags?.[0]) && <span className="bg-muted flex max-w-[80%] items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px]"><span className="size-1.5 shrink-0 rounded-full bg-warning" /><span className="truncate">{stageLabel || contact?.tags?.[0]?.name}</span></span>}
            {showAi ? <Bot aria-hidden className="text-primary ml-auto size-4" />
              : agentName ? <span role="img" aria-label={t("assignedTo", { name: agentName })} title={agentName} className="bg-muted text-muted-foreground ml-auto grid size-5 place-items-center rounded-full border text-[9px] font-bold">{contactInitials(agentName).slice(0, 1)}</span>
                : <UserRoundPlus aria-hidden className="text-muted-foreground ml-auto size-4" />}
          </div>
        </div>
      </button>

      {onRequestDelete && (
        <DropdownMenu>
          <DropdownMenuTrigger
            aria-label={t("moreActionsFor", { name: displayName })}
            className={cn(
              "text-muted-foreground absolute top-2 right-1.5 hidden h-6 w-6 items-center justify-center rounded-md transition-opacity lg:flex",
              // Below lg there is no hover to reveal it: deleting lives in
              // the chat's own actions there.
              "hover:bg-muted hover:text-foreground",
              // Hidden until hover/keyboard focus, but always visible while
              // its own menu is open — otherwise the trigger vanishes the
              // moment focus moves into the popup.
              "opacity-0 group-hover/item:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100",
            )}
          >
            <MoreVertical className="h-4 w-4" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem
              variant="destructive"
              onClick={() => onRequestDelete(conversation)}
            >
              <Trash2 className="h-4 w-4" />
              {t("deleteAction")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
});
