"use client";

import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { fallbackTint } from "@/lib/avatar-tint";
import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { createClient } from "@/lib/supabase/client";
import {
  CONVERSATION_SELECT,
  matchesContactFilters,
  normalizeConversations,
} from "@/lib/inbox/conversations";
import {
  applyInboxFilter,
  applyInboxScope,
  isAwaitingReply,
  groupByUrgency,
  sortConversations,
  type InboxFilter,
  type InboxScope,
  type InboxSort,
} from "@/lib/inbox/inbox-filters";
import { useAuth } from "@/hooks/use-auth";
import { cn } from "@/lib/utils";
import type { Conversation, Tag } from "@/types";
import { MagnifyingGlassIcon as Search, CaretDownIcon as ChevronDown, XIcon as X, TrayIcon as InboxIcon, UserIcon as UserRound, UsersIcon as Users, EnvelopeIcon as Mail, HourglassIcon as Hourglass, TimerIcon as TimerOff, ArrowsDownUpIcon as ArrowDownUp, CheckIcon as Check, BuildingsIcon as Building2 } from "@phosphor-icons/react";
import { formatDistanceToNowStrict } from "date-fns";
import { useLocale, useTranslations } from "next-intl";
import { getDateLocale } from "@/i18n/date-locale";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ScrollArea } from "@/components/ui/scroll-area";

interface ConversationListProps {
  activeConversationId: string | null;
  onSelect: (conversation: Conversation) => void;
  conversations: Conversation[];
  onConversationsLoaded: (conversations: Conversation[]) => void;
  /**
   * Increment to force the fetch effect below to refire. The parent
   * bumps this on realtime reconnect / tab visibility → visible so the
   * list catches up on any events sent while the WS was disconnected
   * or the tab was throttled.
   */
  resyncToken?: number;
  initialFilter?: InboxFilter;
  /** Reports the visible order so the parent can do "close and go to next". */
  onVisibleChange?: (visible: Conversation[]) => void;
}

type Teammate = { user_id: string; full_name: string | null };

// Folders (who owns it) and smart views (what needs attention), Front-style.
const FOLDERS: { value: InboxFilter; icon: typeof InboxIcon; key: string }[] = [
  { value: "mine", icon: UserRound, key: "filterMine" },
  { value: "unassigned", icon: InboxIcon, key: "filterUnassigned" },
  { value: "all", icon: Users, key: "filterAll" },
];
const VIEWS: { value: InboxFilter; icon: typeof InboxIcon; key: string }[] = [
  { value: "unread", icon: Mail, key: "filterUnread" },
  { value: "waiting", icon: Hourglass, key: "filterWaiting" },
  { value: "expiring", icon: TimerOff, key: "filterExpiring" },
];
const SORTS: InboxSort[] = ["newest", "oldest", "waiting"];
const SORT_KEY: Record<InboxSort, string> = {
  newest: "sortNewest",
  oldest: "sortOldest",
  waiting: "sortWaiting",
};

function isTypingTarget(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  return el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName);
}

export function ConversationList({
  activeConversationId,
  onSelect,
  conversations,
  onConversationsLoaded,
  resyncToken = 0,
  initialFilter,
  onVisibleChange,
}: ConversationListProps) {
  const t = useTranslations("Inbox.conversationList");
  const { user } = useAuth();
  const userId = user?.id ?? null;

  // Legacy deep links (?filter=open|pending|closed) map onto the scope switch.
  const [filter, setFilter] = useState<InboxFilter>(() =>
    !initialFilter || ["open", "pending", "closed"].includes(initialFilter) ? "all" : initialFilter,
  );
  const [scope, setScope] = useState<InboxScope>(initialFilter === "closed" ? "closed" : "open");
  const [sort, setSort] = useState<InboxSort>("newest");
  const [search, setSearch] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const [loading, setLoading] = useState(true);
  const [tags, setTags] = useState<Tag[]>([]);
  const [teammates, setTeammates] = useState<Teammate[]>([]);
  // Contact filters (issue #272): tags OR, company exact match.
  const [selectedTagIds, setSelectedTagIds] = useState<string[]>([]);
  const [selectedCompany, setSelectedCompany] = useState<string | null>(null);

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  // Latest callback in a ref so the fetch effect keeps a stable identity:
  // a parent URL change must not trigger a refetch (that refetch used to
  // re-run the deep-link auto-select and wipe the active thread).
  const onConversationsLoadedRef = useRef(onConversationsLoaded);
  useEffect(() => {
    onConversationsLoadedRef.current = onConversationsLoaded;
  });

  useEffect(() => {
    const supabase = createClient();
    let cancelled = false;
    (async () => {
      const { data, error } = await supabase
        .from("conversations")
        .select(CONVERSATION_SELECT)
        .order("last_message_at", { ascending: false });
      if (cancelled) return;
      if (error) {
        console.error("Failed to fetch conversations:", {
          message: error.message,
          details: error.details,
          hint: error.hint,
          code: error.code,
        });
        setLoading(false);
        return;
      }
      onConversationsLoadedRef.current(normalizeConversations(data ?? []));
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [resyncToken]);

  // Tags + teammates: loaded once, small per-account lists.
  useEffect(() => {
    const supabase = createClient();
    let cancelled = false;
    (async () => {
      const [tagsRes, peopleRes] = await Promise.all([
        supabase.from("tags").select("*").order("name"),
        supabase.from("profiles").select("user_id, full_name").order("full_name"),
      ]);
      if (cancelled) return;
      if (tagsRes.data) setTags(tagsRes.data as Tag[]);
      if (peopleRes.data) setTeammates(peopleRes.data as Teammate[]);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const teammateName = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of teammates) m.set(p.user_id, p.full_name || "?");
    return m;
  }, [teammates]);

  const companies = useMemo(() => {
    const set = new Set<string>();
    for (const c of conversations) {
      const co = c.contact?.company?.trim();
      if (co) set.add(co);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [conversations]);

  const scoped = useMemo(() => applyInboxScope(conversations, scope), [conversations, scope]);

  const counts = useMemo(() => {
    const out: Partial<Record<InboxFilter, number>> = {};
    for (const f of [...FOLDERS, ...VIEWS]) {
      out[f.value] = applyInboxFilter(scoped, f.value, now, userId).length;
    }
    return out;
  }, [scoped, now, userId]);

  const visible = useMemo(() => {
    let result = applyInboxFilter(scoped, filter, now, userId);
    if (selectedTagIds.length > 0 || selectedCompany !== null) {
      result = result.filter((c) =>
        matchesContactFilters(c, { tagIds: selectedTagIds, company: selectedCompany }),
      );
    }
    const q = search.trim().toLowerCase();
    if (q) {
      result = result.filter((c) =>
        [c.contact?.name, c.contact?.phone, c.last_message_text].some((v) =>
          v?.toLowerCase().includes(q),
        ),
      );
    }
    return sortConversations(result, sort);
  }, [scoped, filter, now, userId, selectedTagIds, selectedCompany, search, sort]);

  // Triage lanes (open list only); closed list stays one flat lane.
  const lanes = useMemo(() => {
    if (scope !== "open") return [{ key: "all", label: "", tone: "", dot: "", items: visible }];
    const g = groupByUrgency(visible, now);
    return [
      { key: "closing", label: t("laneClosing"), tone: "text-status-critical", dot: "bg-status-critical", items: g.closing },
      { key: "waiting", label: t("laneWaiting"), tone: "text-foreground", dot: "bg-accent-blue", items: g.waiting },
      { key: "rest", label: t("laneRest"), tone: "text-muted-foreground", dot: "bg-muted-foreground", items: g.rest },
    ];
  }, [scope, visible, now, t]);
  const ordered = useMemo(() => lanes.flatMap((l) => l.items), [lanes]);

  useEffect(() => {
    onVisibleChange?.(ordered);
  }, [ordered, onVisibleChange]);

  // j / k (and arrow keys) move through the list, like Front and Gmail.
  const visibleRef = useRef(ordered);
  const activeIdRef = useRef(activeConversationId);
  useEffect(() => {
    visibleRef.current = ordered;
    activeIdRef.current = activeConversationId;
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isTypingTarget(e.target)) return;
      const step = e.key === "j" || e.key === "ArrowDown" ? 1 : e.key === "k" || e.key === "ArrowUp" ? -1 : 0;
      if (!step) return;
      const list = visibleRef.current;
      if (list.length === 0) return;
      e.preventDefault();
      const i = list.findIndex((c) => c.id === activeIdRef.current);
      const next = list[i === -1 ? 0 : Math.min(list.length - 1, Math.max(0, i + step))];
      if (next && next.id !== activeIdRef.current) {
        onSelect(next);
        document.getElementById(`conv-${next.id}`)?.scrollIntoView({ block: "nearest" });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onSelect]);

  const toggleTag = useCallback((id: string) => {
    setSelectedTagIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }, []);

  const allViews = [...FOLDERS, ...VIEWS];
  const current = allViews.find((v) => v.value === filter) ?? FOLDERS[2];
  const hasContactFilters = selectedTagIds.length > 0 || selectedCompany !== null;

  return (
    <div className="flex h-full w-full lg:w-auto">
      {/* Folders panel */}
      <aside className="hidden w-52 shrink-0 flex-col overflow-y-auto px-2 py-3 min-[90rem]:flex">
        <p className="px-2 pb-2 text-sm font-semibold text-foreground">{t("inbox")}</p>
        {FOLDERS.map((f) => (
          <FolderButton key={f.value} active={filter === f.value} icon={f.icon} label={t(f.key)} count={counts[f.value]} onClick={() => setFilter(f.value)} />
        ))}
        <p className="px-2 pt-5 pb-1.5 text-xs font-medium text-muted-foreground">{t("views")}</p>
        {VIEWS.map((f) => (
          <FolderButton key={f.value} active={filter === f.value} icon={f.icon} label={t(f.key)} count={counts[f.value]} onClick={() => setFilter(f.value)} />
        ))}
        {tags.length > 0 && (
          <>
            <p className="px-2 pt-5 pb-1.5 text-xs font-medium text-muted-foreground">{t("tags")}</p>
            {tags.map((tag) => (
              <button
                key={tag.id}
                type="button"
                onClick={() => toggleTag(tag.id)}
                aria-pressed={selectedTagIds.includes(tag.id)}
                className={cn(
                  "flex h-8 items-center gap-2.5 rounded-md px-2 text-[13px] transition-colors",
                  selectedTagIds.includes(tag.id) ? "bg-accent font-medium text-foreground" : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
                )}
              >
                <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: tag.color }} />
                <span className="truncate">{tag.name}</span>
                {selectedTagIds.includes(tag.id) && <Check className="ml-auto size-3.5" />}
              </button>
            ))}
          </>
        )}
      </aside>

      {/* List */}
      <div className="flex h-full w-full flex-col overflow-hidden bg-card lg:w-80 lg:rounded-xl lg:ring-1 lg:ring-foreground/10">
        <div className="flex h-12 shrink-0 items-center gap-2 border-b border-border px-3">
          {/* Below lg the folders panel is hidden; the title becomes the folder switcher. */}
          <DropdownMenu>
            <DropdownMenuTrigger className="inline-flex min-w-0 items-center gap-1 rounded-md px-1 py-1 text-[15px] font-semibold text-foreground hover:bg-muted min-[90rem]:pointer-events-none">
              <span className="truncate">{t(current.key)}</span>
              <ChevronDown className="size-3.5 shrink-0 text-muted-foreground min-[90rem]:hidden" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-56">
              {allViews.map((f) => (
                <DropdownMenuItem key={f.value} onClick={() => setFilter(f.value)}>
                  <f.icon className="size-4" />
                  <span className="flex-1">{t(f.key)}</span>
                  <span className="text-xs tabular-nums text-muted-foreground">{counts[f.value] || ""}</span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          <Tabs value={scope} onValueChange={(v) => setScope(v as InboxScope)} className="ml-auto">
            <TabsList>
              <TabsTrigger value="open" className="px-2.5 text-xs">{t("filterOpen")}</TabsTrigger>
              <TabsTrigger value="closed" className="px-2.5 text-xs">{t("filterClosed")}</TabsTrigger>
            </TabsList>
          </Tabs>
        </div>

        <div className="flex shrink-0 items-center gap-1.5 border-b border-border px-3 py-2">
          <div className="relative flex-1">
            <Search className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("searchPlaceholder")}
              className="h-8 pl-8 text-[13px]"
            />
          </div>
          {companies.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger
                aria-label={t("company")}
                className={cn("inline-flex size-8 items-center justify-center rounded-md hover:bg-muted", selectedCompany ? "text-primary" : "text-muted-foreground")}
              >
                <Building2 className="size-4" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="max-h-64 w-56">
                <DropdownMenuItem onClick={() => setSelectedCompany(null)}>
                  <span className="flex-1">{t("allCompanies")}</span>
                  {selectedCompany === null && <Check className="size-3.5" />}
                </DropdownMenuItem>
                {companies.map((co) => (
                  <DropdownMenuItem key={co} onClick={() => setSelectedCompany(co)}>
                    <span className="flex-1 truncate">{co}</span>
                    {selectedCompany === co && <Check className="size-3.5" />}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger aria-label={t("sort")} className="inline-flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground">
              <ArrowDownUp className="size-4" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              {SORTS.map((s) => (
                <DropdownMenuItem key={s} onClick={() => setSort(s)}>
                  <span className="flex-1">{t(SORT_KEY[s])}</span>
                  {sort === s && <Check className="size-3.5" />}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        {hasContactFilters && (
          <div className="flex shrink-0 flex-wrap items-center gap-1 border-b border-border px-3 py-2">
            {selectedTagIds.map((id) => {
              const tag = tags.find((x) => x.id === id);
              return (
                <button key={id} type="button" onClick={() => toggleTag(id)} className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] text-foreground hover:bg-muted/70">
                  <span className="size-1.5 rounded-full" style={{ backgroundColor: tag?.color ?? "var(--muted-foreground)" }} />
                  <span className="max-w-24 truncate">{tag?.name ?? t("tags")}</span>
                  <X className="size-3" />
                </button>
              );
            })}
            {selectedCompany && (
              <button type="button" onClick={() => setSelectedCompany(null)} className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] text-foreground hover:bg-muted/70">
                <span className="max-w-24 truncate">{selectedCompany}</span>
                <X className="size-3" />
              </button>
            )}
            <button type="button" onClick={() => { setSelectedTagIds([]); setSelectedCompany(null); }} className="px-1 text-[11px] text-muted-foreground hover:text-foreground">
              {t("clearAll")}
            </button>
          </div>
        )}

        {/* min-h-0 is load-bearing: without it the ScrollArea grows to fit
            every row and gets clipped with no scrollbar (issue #229). */}
        <ScrollArea className="min-h-0 flex-1">
          {loading ? (
            <div className="space-y-1 p-2">
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="h-[68px] animate-pulse rounded-md bg-muted/60" />
              ))}
            </div>
          ) : visible.length === 0 ? (
            <div className="flex flex-col items-center px-6 py-16 text-center">
              <current.icon className="size-6 text-muted-foreground/60" />
              <p className="mt-3 text-sm font-medium text-foreground">{t(filter === "mine" ? "emptyMineTitle" : "noConversations")}</p>
              {filter === "mine" && <p className="mt-1 text-xs text-muted-foreground">{t("emptyMineHint")}</p>}
            </div>
          ) : (
            <div className="space-y-3 p-2">
              {lanes.map((lane) =>
                lane.items.length === 0 ? null : (
                  <section key={lane.key} aria-label={lane.label}>
                    {scope === "open" && (
                      <p className={cn("flex items-center gap-2 px-1.5 pb-1.5 text-xs font-medium", lane.tone)}>
                        <span className={cn("size-1.5 rounded-full", lane.dot)} />
                        {lane.label}
                        <span className="text-muted-foreground tabular-nums">{lane.items.length}</span>
                      </p>
                    )}
                    <ul className="flex flex-col gap-1.5">
                      {lane.items.map((conv) => (
                        <ConversationRow
                          key={conv.id}
                          conversation={conv}
                          isActive={conv.id === activeConversationId}
                          onSelect={onSelect}
                          assigneeName={conv.assigned_agent_id ? teammateName.get(conv.assigned_agent_id) ?? "?" : null}
                          isMine={!!userId && conv.assigned_agent_id === userId}
                          t={t}
                        />
                      ))}
                    </ul>
                  </section>
                ),
              )}
            </div>
          )}
        </ScrollArea>
        <p className="hidden shrink-0 border-t border-border px-3 py-1.5 text-[11px] text-muted-foreground lg:block">
          {t("keyboardHint")}
        </p>
      </div>
    </div>
  );
}

function FolderButton({
  active,
  icon: Icon,
  label,
  count,
  onClick,
}: {
  active: boolean;
  icon: typeof InboxIcon;
  label: string;
  count?: number;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex h-8 items-center gap-2.5 rounded-md px-2 text-[13px] transition-colors",
        active ? "bg-card font-medium text-foreground shadow-sm ring-1 ring-border" : "text-muted-foreground hover:bg-card/60 hover:text-foreground",
      )}
    >
      <Icon className="size-4 shrink-0" />
      <span className="truncate">{label}</span>
      <span className="ml-auto text-xs tabular-nums text-muted-foreground">{count || ""}</span>
    </button>
  );
}

function ConversationRow({
  conversation,
  isActive,
  onSelect,
  assigneeName,
  isMine,
  t,
}: {
  conversation: Conversation;
  isActive: boolean;
  onSelect: (conversation: Conversation) => void;
  assigneeName: string | null;
  isMine: boolean;
  t: ReturnType<typeof useTranslations>;
}) {
  const dateLocale = getDateLocale(useLocale());
  const contact = conversation.contact;
  const displayName = contact?.name || contact?.phone || t("unknown");
  const unread = conversation.unread_count > 0;
  const waiting = isAwaitingReply(conversation) && conversation.last_inbound_at;
  const time = conversation.last_message_at
    ? formatDistanceToNowStrict(new Date(conversation.last_message_at), { locale: dateLocale })
    : "";

  return (
    <li id={`conv-${conversation.id}`}>
      <button
        type="button"
        onClick={() => onSelect(conversation)}
        aria-current={isActive ? "true" : undefined}
        className={cn(
          "flex w-full gap-3 rounded-md px-3 py-2.5 text-left transition-colors",
          isActive ? "bg-card ring-2 ring-foreground" : "bg-inset hover:bg-muted",
        )}
      >
        <span className={cn("flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-full text-[13px] font-semibold", fallbackTint(displayName))}>
          {contact?.avatar_url ? <img src={contact.avatar_url} alt="" className="size-9 object-cover" /> : displayName.charAt(0).toUpperCase()}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-2">
            <span className={cn("truncate text-[13px]", unread ? "font-semibold text-foreground" : "font-medium text-foreground/90")}>{displayName}</span>
            <span className={cn("ml-auto shrink-0 text-[11px] tabular-nums", unread ? "font-medium text-foreground" : "text-muted-foreground")}>{time}</span>
          </span>
          <span className="mt-0.5 flex items-center gap-2">
            <span className={cn("truncate text-[13px]", unread ? "text-foreground" : "text-muted-foreground")}>
              {conversation.last_message_text || t("noMessagesYet")}
            </span>
            {unread && (
              <span className="ml-auto flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold text-primary-foreground">
                {conversation.unread_count}
              </span>
            )}
          </span>
          <span className="mt-1.5 flex items-center gap-2 text-[11px] text-muted-foreground">
            {waiting && (
              <span className="inline-flex items-center gap-1 text-amber-600 dark:text-status-warning">
                <Hourglass className="size-3" />
                {t("waitingFor", { time: formatDistanceToNowStrict(new Date(conversation.last_inbound_at!), { locale: dateLocale }) })}
              </span>
            )}
            {conversation.status === "pending" && <span>{t("filterPending")}</span>}
            <span className="ml-auto inline-flex items-center gap-1">
              {assigneeName ? (
                <>
                  <span className={cn("flex size-4 items-center justify-center rounded-full text-[9px] font-semibold", fallbackTint(assigneeName))}>
                    {assigneeName.charAt(0).toUpperCase()}
                  </span>
                  <span className="max-w-20 truncate">{isMine ? t("you") : assigneeName}</span>
                </>
              ) : (
                <span>{t("filterUnassigned")}</span>
              )}
            </span>
          </span>
        </span>
      </button>
    </li>
  );
}
