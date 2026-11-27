import type { Conversation, ConversationStatus } from "@/types";

export const INBOX_FILTERS = [
  "mine",
  "all",
  "unread",
  "waiting",
  "unassigned",
  "expiring",
  "open",
  "pending",
  "closed",
] as const;

export type InboxFilter = (typeof INBOX_FILTERS)[number];

const WINDOW_MS = 24 * 60 * 60 * 1000;
const EXPIRING_WITHIN_MS = 2 * 60 * 60 * 1000;

export function parseInboxFilter(raw: string | null | undefined): InboxFilter {
  return (INBOX_FILTERS as readonly string[]).includes(raw ?? "")
    ? (raw as InboxFilter)
    : "all";
}

export function isAwaitingReply(c: Conversation): boolean {
  if (c.status === "closed" || !c.last_inbound_at) return false;
  if (!c.last_reply_at) return true;
  return new Date(c.last_reply_at).getTime() < new Date(c.last_inbound_at).getTime();
}

export function isWindowClosing(c: Conversation, now: number): boolean {
  if (!isAwaitingReply(c) || !c.last_inbound_at) return false;
  const closesAt = new Date(c.last_inbound_at).getTime() + WINDOW_MS;
  return closesAt > now && closesAt - now <= EXPIRING_WITHIN_MS;
}

function byOldestInbound(a: Conversation, b: Conversation): number {
  return (a.last_inbound_at ?? "").localeCompare(b.last_inbound_at ?? "");
}

export function applyInboxFilter(
  conversations: Conversation[],
  filter: InboxFilter,
  now: number,
  userId?: string | null,
): Conversation[] {
  switch (filter) {
    case "mine":
      return userId
        ? conversations.filter((c) => c.status !== "closed" && c.assigned_agent_id === userId)
        : [];
    case "all":
      return conversations;
    case "unread":
      return conversations.filter((c) => c.unread_count > 0);
    case "waiting":
      return conversations.filter(isAwaitingReply).sort(byOldestInbound);
    case "expiring":
      return conversations.filter((c) => isWindowClosing(c, now)).sort(byOldestInbound);
    case "unassigned":
      return conversations.filter((c) => c.status === "open" && !c.assigned_agent_id);
    default:
      return conversations.filter((c) => c.status === (filter as ConversationStatus));
  }
}

/** Front/Intercom-style Open vs Closed switch above the list. Pending counts as open. */
export type InboxScope = "open" | "closed";

export function applyInboxScope(conversations: Conversation[], scope: InboxScope): Conversation[] {
  return conversations.filter((c) => (c.status === "closed") === (scope === "closed"));
}

export type InboxSort = "newest" | "oldest" | "waiting";

/** Returns a new array. "waiting" = customers waiting longest first; others sink to the bottom by recency. */
export function sortConversations(conversations: Conversation[], sort: InboxSort): Conversation[] {
  const last = (c: Conversation) => c.last_message_at ?? c.updated_at ?? "";
  const out = [...conversations];
  if (sort === "newest") return out.sort((a, b) => last(b).localeCompare(last(a)));
  if (sort === "oldest") return out.sort((a, b) => last(a).localeCompare(last(b)));
  return out.sort((a, b) => {
    const wa = isAwaitingReply(a), wb = isAwaitingReply(b);
    if (wa !== wb) return wa ? -1 : 1;
    return wa ? byOldestInbound(a, b) : last(b).localeCompare(last(a));
  });
}

export interface UrgencyGroups {
  closing: Conversation[];
  waiting: Conversation[];
  rest: Conversation[];
}

/**
 * Triage lanes for the open list: free reply window closing soon, then
 * waiting on us, then everything else. Keeps the incoming order inside
 * each lane so the chosen sort still applies.
 */
export function groupByUrgency(conversations: Conversation[], now: number): UrgencyGroups {
  const out: UrgencyGroups = { closing: [], waiting: [], rest: [] };
  for (const c of conversations) {
    if (isWindowClosing(c, now)) out.closing.push(c);
    else if (isAwaitingReply(c)) out.waiting.push(c);
    else out.rest.push(c);
  }
  return out;
}
