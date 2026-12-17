import type { SupabaseClient } from '@supabase/supabase-js';
import type { ReadingPosition } from '@/hooks/use-message-scroll';
import type { Conversation, Message, Tag } from '@/types';
import { CONVERSATION_SELECT, normalizeConversation } from './conversations';
import {
  loadInboxFilterState,
  saveInboxFilterState,
  type InboxFilterState,
} from './filter-storage';
import { changedConversations, conversationPages } from './load-conversations';
import { loadPendingWork, savePendingWork } from './draft-storage';
import {
  mergeMessageSnapshot,
  messagesBefore,
  precedes,
  sortMessages,
  updateMessage,
} from './messages';
import { isOutgoing, isUnsent, type OutgoingMessage } from './outgoing';
import {
  mergeConversationRows,
  mergeConversationSnapshot,
  mergeUnreadState,
  sortConversations,
  type UnreadState,
} from './unread';

export const INBOX_CACHE_LIMIT = 20;
/** Deletions and contact edits leave no trace in a partial refresh. */
export const FULL_REFRESH_MS = 5 * 60_000;
/** Covers transactions that started before the last fetch and ended after it. */
const OVERLAP_MS = 60_000;

export interface InboxThread {
  messages: Message[];
  loaded: boolean;
  /** There are earlier messages that have not been read yet. */
  hasOlder: boolean;
  /** Unread among those. They are read along with the ones on screen. */
  olderUnread: string[];
  /** Latest customer message, when it is before the loaded ones. */
  lastCustomerAt: string | null;
}
const EMPTY_THREAD: InboxThread = {
  messages: [],
  loaded: false,
  hasOlder: false,
  olderUnread: [],
  lastCustomerAt: null,
};

/**
 * Messages from the part not loaded yet. They come with their page: added now,
 * the next page would be asked from them, skipping what is in between.
 */
function leaveForLater(thread: InboxThread, rows: Message[]): InboxThread {
  const unread = rows
    .filter((m) => m.inbox_unread === true && !thread.olderUnread.includes(m.id))
    .map((m) => m.id);
  return unread.length
    ? { ...thread, olderUnread: [...thread.olderUnread, ...unread] }
    : thread;
}

/** What a read of the newest messages knows about the ones before. */
export type ThreadPage = Pick<
  InboxThread,
  'hasOlder' | 'olderUnread' | 'lastCustomerAt'
>;

export type InboxQueue = 'all' | 'mine' | 'unassigned' | 'ai' | 'team';
export interface InboxView extends InboxFilterState {
  queue: InboxQueue;
  oldestFirst: boolean;
  unreplied: boolean;
}

export interface InboxState {
  conversations: Conversation[];
  /** There is something to show: the first page has arrived. */
  loaded: boolean;
  /** Every page has arrived. Counts and search are partial until then. */
  complete: boolean;
  failed: boolean;
  threads: ReadonlyMap<string, InboxThread>;
  view: InboxView;
  /** Bumped when the open thread may have missed events. */
  resyncToken: number;
  realtimeConnected: boolean;
  whatsappConnected: boolean | null;
  hasAi: boolean;
  agents: ReadonlyMap<string, string>;
  stages: ReadonlyMap<string, string>;
  tags: Tag[];
}

/** Where the list was left: what was on screen, and how far down. */
export interface ListPosition {
  top: number;
  rows: { id: string; offset: number }[];
}

let created = 0;

/**
 * The inbox of one user in one account, kept in memory above the routes so
 * that leaving the screen does not throw it away.
 *
 * One instance per user and account. Changing either one, or losing access,
 * replaces the instance; a late response then lands in the discarded one.
 * Nothing here is written to disk except the filters and what the agent wrote
 * and has not been sent (sessionStorage).
 */
export class InboxStore {
  /** React key: a new instance must not inherit component state. */
  readonly id = ++created;
  private state: InboxState;
  private listeners = new Set<() => void>();
  private deletedListeners = new Set<(id: string, own: boolean) => void>();
  private aborter = new AbortController();
  private running: Promise<void> | null = null;
  private queued: 'changes' | 'full' | null = null;
  private since: number | null = null;
  private fullAt = 0;
  private hydrating = new Set<string>();
  private reported = new Set<string>();
  private activeId: string | null = null;
  /** Apart from the threads: typing must not touch the messages. */
  private drafts: Map<string, string>;
  private readonly workKey: string | null;
  readonly readingPositions = { current: new Map<string, ReadingPosition>() };
  listPosition: ListPosition | null = null;

  saveListPosition = (position: ListPosition) => {
    this.listPosition = position;
  };

  constructor(
    readonly accountId: string,
    private client: SupabaseClient,
    userId?: string
  ) {
    this.workKey = userId ? `${userId}:${accountId}` : null;
    const { drafts, unsent } = loadPendingWork(this.workKey);
    this.drafts = new Map(drafts);
    const threads = new Map<string, InboxThread>();
    for (const message of unsent) {
      const thread = threads.get(message.conversation_id) ?? EMPTY_THREAD;
      threads.set(message.conversation_id, {
        ...thread,
        messages: sortMessages([...thread.messages, message]),
      });
    }
    this.state = {
      conversations: [],
      loaded: false,
      complete: false,
      failed: false,
      threads,
      view: {
        ...loadInboxFilterState(accountId),
        queue: 'all',
        oldestFirst: false,
        unreplied: false,
      },
      resyncToken: 0,
      realtimeConnected: false,
      whatsappConnected: null,
      hasAi: false,
      agents: new Map(),
      stages: new Map(),
      tags: [],
    };
  }

  getState = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  onDeleted = (listener: (id: string, own: boolean) => void) => {
    this.deletedListeners.add(listener);
    return () => {
      this.deletedListeners.delete(listener);
    };
  };
  set = (patch: Partial<InboxState>) => {
    if (
      (Object.keys(patch) as (keyof InboxState)[]).every((key) =>
        Object.is(this.state[key], patch[key])
      )
    )
      return;
    this.state = { ...this.state, ...patch };
    this.notify();
  };
  private notify() {
    for (const listener of [...this.listeners]) listener();
  }

  /** Started by the sync component; aborted when it goes away. */
  start() {
    if (this.aborter.signal.aborted) this.aborter = new AbortController();
  }
  stop() {
    this.aborter.abort();
    this.running = null;
    this.queued = null;
  }

  // --- Conversations -------------------------------------------------

  private has(id: string) {
    return this.state.conversations.some((row) => row.id === id);
  }
  private setConversations(rows: Conversation[]) {
    this.set({ conversations: sortConversations(rows) });
  }

  patchConversation = (
    id: string,
    patch: (row: Conversation) => Conversation
  ) => {
    let changed = false;
    const rows = this.state.conversations.map((row) => {
      if (row.id !== id) return row;
      const next = patch(row);
      changed ||= next !== row;
      return next;
    });
    if (changed) this.setConversations(rows);
  };

  addConversation = (row: Conversation) => {
    if (!this.has(row.id))
      this.setConversations([row, ...this.state.conversations]);
  };

  /** `own`: deleted from this tab, not by someone else. */
  removeConversation = (id: string, own = false) => {
    if (this.has(id))
      this.set({
        conversations: this.state.conversations.filter((row) => row.id !== id),
      });
    if (this.state.threads.has(id)) {
      const threads = new Map(this.state.threads);
      threads.delete(id);
      this.setThreads(threads);
    }
    this.drafts.delete(id);
    this.saveWork();
    for (const listener of [...this.deletedListeners]) listener(id, own);
  };

  /**
   * Bring the list up to date. Calls made while one is running collapse into
   * a single follow-up. What is on screen is never cleared meanwhile.
   */
  refresh = (kind: 'changes' | 'full' = 'changes'): Promise<void> => {
    if (this.aborter.signal.aborted) return Promise.resolve();
    if (this.running) {
      if (this.queued !== 'full') this.queued = kind;
      return this.running;
    }
    const { signal } = this.aborter;
    const run = async () => {
      let next: typeof this.queued = kind;
      while (next && !signal.aborted) {
        this.queued = null;
        await this.load(next);
        if (signal.aborted) return;
        next = this.queued;
      }
    };
    const running = run().finally(() => {
      if (this.running === running) this.running = null;
    });
    this.running = running;
    return running;
  };

  private async load(kind: 'changes' | 'full') {
    const { signal } = this.aborter;
    const baseline = this.state.conversations;
    const startedAt = Date.now();
    try {
      if (
        kind === 'changes' &&
        this.state.complete &&
        this.since !== null &&
        startedAt - this.fullAt < FULL_REFRESH_MS
      ) {
        const rows = await changedConversations(
          this.client,
          new Date(this.since - OVERLAP_MS).toISOString(),
          signal
        );
        if (signal.aborted) return;
        if (rows) {
          this.advance(rows);
          this.setConversations(
            mergeConversationRows(this.state.conversations, rows, baseline)
          );
          this.set({ failed: false });
          return;
        }
      }
      const all: Conversation[] = [];
      for await (const rows of conversationPages(this.client, signal)) {
        if (signal.aborted) return;
        all.push(...rows);
        if (!this.state.complete) {
          this.setConversations(
            mergeConversationRows(this.state.conversations, rows, baseline)
          );
          this.set({ loaded: true, failed: false });
        }
      }
      if (signal.aborted) return;
      this.advance(all);
      this.fullAt = startedAt;
      const current = this.state.conversations;
      const merged = mergeConversationSnapshot(current, all, baseline);
      // The open chat stays even if the list no longer includes it.
      const active = current.find((row) => row.id === this.activeId);
      if (active && !merged.some((row) => row.id === active.id))
        merged.push(active);
      this.setConversations(merged);
      this.set({ loaded: true, complete: true, failed: false });
    } catch (error) {
      if (signal.aborted) return;
      // Supabase errors have non-enumerable properties: log fields explicitly.
      const { message, details, hint, code } = error as Record<string, unknown>;
      console.error('Failed to fetch conversations:', {
        message,
        details,
        hint,
        code,
      });
      this.set({ failed: true });
    }
  }

  /** Server clock, and only from fetches: an event may have skipped others. */
  private advance(rows: Conversation[]) {
    for (const row of rows) {
      const at = Date.parse(row.updated_at);
      if (at > (this.since ?? 0)) this.since = at;
    }
  }

  /**
   * Realtime payloads carry no contact, and may arrive for a chat we have not
   * seen. Read the row with its joins and fill the gap.
   */
  hydrate = async (id: string) => {
    if (this.hydrating.has(id)) return;
    this.hydrating.add(id);
    const { signal } = this.aborter;
    try {
      const { data, error } = await this.client
        .from('conversations')
        .select(CONVERSATION_SELECT)
        .eq('id', id)
        .maybeSingle();
      if (signal.aborted) return;
      if (error) {
        console.error('Failed to hydrate conversation:', {
          message: error.message,
          details: error.details,
          hint: error.hint,
          code: error.code,
        });
        return;
      }
      if (!data) return;
      const fetched = normalizeConversation(data);
      // Keep what we have: an event may be fresher than this read.
      if (this.has(id))
        this.patchConversation(id, (row) =>
          row.contact ? row : { ...row, contact: fetched.contact }
        );
      else this.addConversation(fetched);
    } finally {
      this.hydrating.delete(id);
    }
  };

  onMessageEvent = (event: { eventType: string; new: Message }) => {
    const message = event.new;
    if (event.eventType === 'UPDATE') this.updateMessage(message.id, message);
    if (event.eventType !== 'INSERT') return;
    this.addMessage(message);
    if (!this.has(message.conversation_id)) {
      void this.hydrate(message.conversation_id);
      return;
    }
    this.patchConversation(message.conversation_id, (row) =>
      // A late event must not bring back an older preview.
      row.last_message_at &&
      Date.parse(row.last_message_at) > Date.parse(message.created_at)
        ? row
        : {
            ...row,
            last_message_text: message.content_text ?? '',
            last_message_at: message.created_at,
          }
    );
  };

  onConversationEvent = (event: {
    eventType: string;
    new: Conversation;
    old: Partial<Conversation>;
  }) => {
    const row = event.new;
    if (event.eventType === 'DELETE') {
      // Only the primary key travels on DELETE.
      if (event.old?.id) this.removeConversation(event.old.id);
      return;
    }
    if (!this.has(row.id)) {
      if (event.eventType === 'INSERT') this.addConversation(row);
      void this.hydrate(row.id);
    } else if (event.eventType === 'UPDATE')
      this.patchConversation(row.id, (current) =>
        mergeUnreadState(current, { ...current, ...row })
      );
  };

  /** Counters and previews read by the shared unread total. */
  applySnapshot = (rows: UnreadState[]) => {
    const incoming = new Map(rows.map((row) => [row.id, row]));
    let changed = false;
    const next = this.state.conversations.map((row) => {
      const update = incoming.get(row.id);
      incoming.delete(row.id);
      if (!update) return row;
      const merged = mergeUnreadState(row, { ...row, ...update });
      if (
        merged.unread_count === row.unread_count &&
        merged.unread_revision === row.unread_revision &&
        merged.last_message_at === row.last_message_at &&
        merged.last_message_text === row.last_message_text
      )
        return row;
      changed = true;
      return merged;
    });
    if (changed) this.setConversations(next);
    // A chat whose INSERT was lost. Ask once; a refresh brings it in.
    if (this.state.complete) {
      const unknown = [...incoming.keys()].filter(
        (id) => !this.reported.has(id)
      );
      for (const id of unknown) this.reported.add(id);
      if (unknown.length) void this.refresh();
    }
  };

  resync = (kind: 'changes' | 'full' = 'changes') => {
    void this.refresh(kind);
    this.set({ resyncToken: this.state.resyncToken + 1 });
  };
  resyncThread = () =>
    this.set({ resyncToken: this.state.resyncToken + 1 });

  // --- View ----------------------------------------------------------

  setView = (patch: Partial<InboxView>) => {
    const view = { ...this.state.view, ...patch };
    this.set({ view });
    const { search, filter, selectedTagIds, selectedCompany } = view;
    saveInboxFilterState(this.accountId, {
      search,
      filter,
      selectedTagIds,
      selectedCompany,
    });
  };

  // --- Messages of the recently opened threads ------------------------

  thread = (id: string | null): InboxThread =>
    (id && this.state.threads.get(id)) || EMPTY_THREAD;

  private setThreads(threads: Map<string, InboxThread>) {
    for (const [id, thread] of threads) {
      if (threads.size <= INBOX_CACHE_LIMIT) break;
      if (
        id !== this.activeId &&
        !thread.messages.some(isUnsent)
      )
        threads.delete(id);
    }
    for (const id of this.readingPositions.current.keys())
      if (!threads.has(id)) this.readingPositions.current.delete(id);
    this.set({ threads });
    const pending = this.unsent.rows.length > 0;
    if (pending || this.unsentRows().length) this.saveWork();
  }
  private patchThread(
    id: string,
    patch: (thread: InboxThread) => InboxThread
  ) {
    const thread = this.state.threads.get(id);
    if (!thread) return;
    const next = patch(thread);
    if (next === thread) return;
    this.setThreads(new Map(this.state.threads).set(id, next));
  }

  /** Mark a thread as the one on screen, making it the most recent. */
  openThread = (id: string | null) => {
    if (this.activeId === id && (!id || this.state.threads.has(id))) return;
    this.activeId = id;
    if (!id) return;
    const threads = new Map(this.state.threads);
    const thread = threads.get(id) ?? EMPTY_THREAD;
    threads.delete(id);
    threads.set(id, thread);
    this.setThreads(threads);
  };

  setMessages = (
    id: string,
    rows: Message[],
    baseline: Message[],
    page?: ThreadPage
  ) =>
    this.patchThread(id, (thread) => {
      const fetched = rows.filter((m) => m.conversation_id === id);
      const before = page?.hasOlder
        ? messagesBefore(thread.messages, fetched)
        : [];
      // Until the first read, what is there came loose.
      const kept = thread.loaded ? before : [];
      const loose = thread.loaded ? [] : before;
      const next = {
        loaded: true,
        hasOlder: kept.length ? thread.hasOlder : (page?.hasOlder ?? false),
        olderUnread: page
          ? [...new Set([...page.olderUnread, ...thread.olderUnread])]
          : [],
        lastCustomerAt: page?.lastCustomerAt ?? null,
        messages: mergeMessageSnapshot(
          thread.messages.filter((m) => !loose.includes(m)),
          [...kept, ...fetched],
          baseline
        ),
      };
      return leaveForLater(next, loose);
    });

  /** An earlier page, asked for by scrolling up. */
  addOlderMessages = (id: string, rows: Message[], hasOlder: boolean) =>
    this.patchThread(id, (thread) => {
      const known = new Set(thread.messages.map((m) => m.id));
      return {
        ...thread,
        hasOlder,
        messages: sortMessages([
          ...rows.filter((m) => m.conversation_id === id && !known.has(m.id)),
          ...thread.messages,
        ]),
      };
    });

  addMessage = (message: Message) =>
    this.patchThread(message.conversation_id, (thread) => {
      if (thread.messages.some((m) => m.id === message.id)) return thread;
      if (
        thread.hasOlder &&
        !isOutgoing(message) &&
        precedes(message, thread.messages)
      )
        return leaveForLater(thread, [message]);
      return {
        ...thread,
        messages: sortMessages([...thread.messages, message]),
      };
    });

  /** A message written here that was discarded, or goes back to the field. */
  removeMessage = (conversation: string, id: string) =>
    this.patchThread(conversation, (thread) => ({
      ...thread,
      messages: thread.messages.filter((m) => m.id !== id),
    }));

  updateMessage = (
    id: string,
    updates: Partial<OutgoingMessage>,
    conversation?: string
  ) => {
    const owner = conversation ?? updates.conversation_id;
    for (const [threadId, thread] of this.state.threads) {
      if (owner && owner !== threadId) continue;
      if (!thread.messages.some((m) => m.id === id)) continue;
      this.patchThread(threadId, (current) => ({
        ...current,
        messages: updateMessage(current.messages, id, updates),
      }));
      return;
    }
  };

  acknowledgeMessages = (id: string, ids: string[]) => {
    const read = new Set(ids);
    this.patchThread(id, (thread) =>
      thread.messages.some((m) => read.has(m.id) && m.inbox_unread) ||
      thread.olderUnread.some((m) => read.has(m))
        ? {
            ...thread,
            olderUnread: thread.olderUnread.filter((m) => !read.has(m)),
            messages: thread.messages.map((m) =>
              read.has(m.id) ? { ...m, inbox_unread: false } : m
            ),
          }
        : thread
    );
  };

  // --- What the agent wrote and has not been sent ----------------------

  draft = (id: string | null): string => (id && this.drafts.get(id)) || '';

  setDraft = (id: string, draft: string) => {
    if (this.draft(id) === draft) return;
    if (draft) this.drafts.set(id, draft);
    else this.drafts.delete(id);
    this.saveWork();
    this.notify();
  };

  private unsent: { threads?: InboxState['threads']; rows: OutgoingMessage[] } =
    { rows: [] };

  private unsentRows() {
    const { threads } = this.state;
    // Typing saves on every key: look through the threads only if they changed.
    if (this.unsent.threads !== threads)
      this.unsent = {
        threads,
        rows: [...threads.values()].flatMap((thread) =>
          thread.messages.filter(isUnsent)
        ),
      };
    return this.unsent.rows;
  }

  private saveWork() {
    savePendingWork(this.workKey, {
      drafts: [...this.drafts],
      unsent: this.unsentRows(),
    });
  }
}
