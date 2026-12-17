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
import {
  cursorOf,
  FIRST_PAGE,
  undatedConversations,
  VIEW_PAGE,
  viewPage,
  type Cursor,
} from './view-pages';
import { loadPendingWork, savePendingWork } from './draft-storage';
import {
  mergeMessageSnapshot,
  messagesBefore,
  precedes,
  sortMessages,
  updateMessage,
} from './messages';
import { isOutgoing, isUnsent, type OutgoingMessage } from './outgoing';
import type { InboxPulse } from './pulse';
import {
  mergeConversationRows,
  mergeConversationSnapshot,
  mergeUnreadState,
  sortConversations,
  type UnreadState,
} from './unread';
import { EVERYTHING, matchesView, viewKey } from './view';

export const INBOX_CACHE_LIMIT = 20;
/** Deletions and contact edits leave no trace in a partial refresh. */
export const FULL_REFRESH_MS = 5 * 60_000;
/** Covers transactions that started before the last fetch and ended after it. */
const OVERLAP_MS = 60_000;
/**
 * Chats kept ready on opening the inbox. A smaller account fits whole, and
 * its filters and search never wait for the server; in a bigger one, what is
 * further down is asked for when it is needed.
 */
export const INBOX_WINDOW = 500;
/** Rows left below the screen when more are asked for. */
const AHEAD = 60;
/** Pause in typing before searching on the server. */
export const SEARCH_PAUSE_MS = 250;
/** What Realtime usually takes: only past it was something missed. */
export const REALTIME_GRACE_MS = 1_500;
/** Chats out of the list that may be fetched one by one, per period. */
const HYDRATIONS = 5;
const CATCH_UP_MS = 15_000;

/** `preview`: the first page is enough until the inbox is opened. */
export type InboxDepth = 'preview' | 'window';
type Refresh = 'changes' | 'top' | 'full';
const WEIGHT: Record<Refresh, number> = { changes: 0, top: 1, full: 2 };

/** How far the server has been read for one way of filtering the list. */
interface Coverage {
  cursor: Cursor | null;
  done: boolean;
}

const dateOf = (row: Conversation) =>
  Date.parse(row.last_message_at ?? row.created_at) || 0;
/** Where a row falls in the list, against the last one that was read. */
function past(row: Conversation, edge: Cursor, oldestFirst: boolean): boolean {
  if (edge.at === null) return false;
  const order = dateOf(row) - Date.parse(edge.at) || (row.id < edge.id ? -1 : row.id > edge.id ? 1 : 0);
  return oldestFirst ? order > 0 : order < 0;
}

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
  /** Newest first, and without gaps: in an account that does not fit, down
   *  to where the current filters have been read. */
  conversations: Conversation[];
  /** There is something to show: the first page has arrived. */
  loaded: boolean;
  /** Nothing else on the server matches the current filters. */
  complete: boolean;
  failed: boolean;
  /** The next rows of the current filters are on their way. */
  loadingMore: boolean;
  /** Those rows could not be read. */
  moreFailed: boolean;
  /** From the server when not every chat is here to be counted. */
  queueCounts: Record<InboxQueue, number> | null;
  /** To filter by, when they cannot be taken from the chats. */
  companies: string[] | null;
  /** The chat on screen, or the last one that was. */
  activeThread: string | null;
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

/** Supabase errors have non-enumerable properties: log fields explicitly. */
function logFailure(what: string, error: unknown) {
  const { message, details, hint, code } = error as Record<string, unknown>;
  console.error(what, { message, details, hint, code });
}

/** Kept by the database; not in the shared type. */
type RowWithLastMessage = {
  id: string;
  last_inbox_message_id?: string | null;
};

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
  private queued: Refresh | null = null;
  /** Every chat known, also those beyond what the list shows. */
  private rows: Conversation[] = [];
  private depth: InboxDepth = 'window';
  /** The list was read down to where `depth` says. */
  private settled = false;
  /** That reading reached the end of the account. */
  private entire = false;
  /** Otherwise, the last row of it. Above this there are no gaps. */
  private base: Cursor | null = null;
  private coverage = new Map<string, Coverage>();
  private paging: AbortController | null = null;
  private pageTimer: ReturnType<typeof setTimeout> | undefined;
  private hydrations: number[] = [];
  private catchUpTimer: ReturnType<typeof setTimeout> | undefined;
  private missedTimer: ReturnType<typeof setTimeout> | undefined;
  private threadTimer: ReturnType<typeof setTimeout> | undefined;
  /** Last message a thread was read again for, so that it is only once. */
  private askedThread: string | null = null;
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
    if (this.whole || this.paging || this.state.complete) return;
    const first = position.rows[0]?.id;
    const shown = this.matching();
    const at = shown.findIndex((row) => row.id === first);
    const below = this.state.view.oldestFirst ? at : shown.length - 1 - at;
    if (at >= 0 && below < AHEAD) this.loadMore();
  };

  constructor(
    readonly accountId: string,
    private client: SupabaseClient,
    private userId?: string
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
      loadingMore: false,
      moreFailed: false,
      queueCounts: null,
      companies: null,
      activeThread: null,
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
    if (patch.conversations) {
      this.rows = patch.conversations;
      if (patch.complete !== undefined)
        this.settled = this.entire = patch.complete;
    }
    this.commit(patch);
  };
  private commit(patch: Partial<InboxState>) {
    if (
      (Object.keys(patch) as (keyof InboxState)[]).every((key) =>
        Object.is(this.state[key], patch[key])
      )
    )
      return;
    this.state = { ...this.state, ...patch };
    this.notify();
  }
  private notify() {
    for (const listener of [...this.listeners]) listener();
  }

  /** Started by the sync component; aborted when it goes away. */
  start(depth: InboxDepth = 'window') {
    if (this.aborter.signal.aborted) this.aborter = new AbortController();
    if (depth === 'window' && this.depth === 'preview' && !this.entire)
      this.settled = false;
    this.depth = depth;
  }
  stop() {
    this.aborter.abort();
    this.running = null;
    this.queued = null;
    this.paging?.abort();
    this.paging = null;
    for (const timer of [
      this.pageTimer,
      this.catchUpTimer,
      this.missedTimer,
      this.threadTimer,
    ])
      clearTimeout(timer);
    this.catchUpTimer = undefined;
  }

  // --- Conversations -------------------------------------------------

  /** There is nothing on the server that is not here. */
  private get whole() {
    return this.entire || !!this.coverage.get(EVERYTHING)?.done;
  }
  private has(id: string) {
    return this.rows.some((row) => row.id === id);
  }
  private setConversations(
    rows: Conversation[],
    patch: Partial<InboxState> = {}
  ) {
    this.rows = sortConversations(rows);
    this.publish(patch);
  }

  /**
   * What the list gets: what is known, down to where the server has been read
   * for these filters. A chat known from further down would look like the next
   * one, hiding that there are others in between.
   */
  private publish(patch: Partial<InboxState> = {}) {
    const view = patch.view ?? this.state.view;
    const read = this.coverage.get(viewKey(view));
    const complete = this.settled && (this.whole || !!read?.done);
    let conversations = this.rows;
    const edge = read ? read.cursor : view.oldestFirst ? null : this.base;
    if (!this.whole && !read?.done && this.base) {
      const within = this.rows.filter(
        (row) =>
          // The open chat stays, wherever it is.
          row.id === this.activeId ||
          (edge !== null && !past(row, edge, view.oldestFirst))
      );
      if (within.length < this.rows.length) conversations = within;
    }
    const before = this.state.conversations;
    if (
      conversations.length === before.length &&
      conversations.every((row, i) => row === before[i])
    )
      conversations = before;
    this.commit({ ...patch, conversations, complete });
  }

  private matched?: { rows: Conversation[]; view: InboxView; hasAi: boolean; result: Conversation[] };
  private matching() {
    const { conversations: rows, view, hasAi } = this.state;
    const last = this.matched;
    if (!last || last.rows !== rows || last.view !== view || last.hasAi !== hasAi)
      this.matched = {
        rows,
        view,
        hasAi,
        result: rows.filter((row) =>
          matchesView(row, view, { userId: this.userId, hasAi })
        ),
      };
    return this.matched!.result;
  }

  patchConversation = (
    id: string,
    patch: (row: Conversation) => Conversation
  ) => {
    let changed = false;
    const rows = this.rows.map((row) => {
      if (row.id !== id) return row;
      const next = patch(row);
      changed ||= next !== row;
      return next;
    });
    if (changed) this.setConversations(rows);
  };

  addConversation = (row: Conversation) => {
    if (!this.has(row.id))
      this.setConversations([row, ...this.rows]);
  };

  /** `own`: deleted from this tab, not by someone else. */
  removeConversation = (id: string, own = false) => {
    if (this.has(id)) this.setConversations(this.rows.filter((row) => row.id !== id));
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
   *
   * `top` also reads the first page again: taking a tag off a contact leaves
   * no trace to ask for.
   */
  refresh = (kind: Refresh = 'changes'): Promise<void> => {
    if (this.aborter.signal.aborted) return Promise.resolve();
    if (this.running) {
      if (!this.queued || WEIGHT[kind] > WEIGHT[this.queued]) this.queued = kind;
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

  /** Null when they are too many: what is known may have gaps. */
  private async changes(signal: AbortSignal) {
    return this.since === null
      ? null
      : changedConversations(
          this.client,
          new Date(this.since - OVERLAP_MS).toISOString(),
          signal
        );
  }

  private async load(kind: Refresh) {
    const { signal } = this.aborter;
    const baseline = this.rows;
    const startedAt = Date.now();
    try {
      if (
        kind !== 'full' &&
        this.settled &&
        this.since !== null &&
        startedAt - this.fullAt < FULL_REFRESH_MS &&
        // Reading them all is a single request anyway.
        !(kind === 'top' && this.entire && this.rows.length < FIRST_PAGE)
      ) {
        const rows = await this.changes(signal);
        if (signal.aborted) return;
        let top: Conversation[] = [];
        if (rows && kind === 'top')
          for await (top of conversationPages(this.client, signal)) break;
        if (signal.aborted) return;
        if (rows) {
          this.advance(rows);
          this.setConversations(
            mergeConversationRows(
              mergeConversationRows(this.rows, top, baseline),
              rows,
              baseline
            ),
            { failed: false }
          );
          return;
        }
      }
      const all: Conversation[] = [];
      let entire = true;
      for await (const rows of conversationPages(this.client, signal)) {
        if (signal.aborted) return;
        all.push(...rows);
        const last = rows.at(-1);
        if (!this.settled) {
          if (last) this.base = cursorOf(last);
          this.setConversations(
            mergeConversationRows(this.rows, rows, baseline),
            { loaded: true, failed: false }
          );
        }
        if (this.depth === 'preview') {
          entire = rows.length < FIRST_PAGE;
          break;
        }
        if (all.length >= INBOX_WINDOW) {
          entire = false;
          break;
        }
      }
      if (signal.aborted) return;

      const previous = this.settled ? this.base : null;
      let older: Conversation[] | null = [];
      if (!entire) {
        const undated = undatedConversations(this.client, signal);
        // Awaited below; if the other one fails first, this one is not loose.
        undated.catch(() => {});
        // Those further down are not in this reading, but may have changed.
        older = previous ? await this.changes(signal) : [];
        older = older && [...older, ...(await undated)];
        if (signal.aborted) return;
      }
      this.advance(all);
      this.fullAt = startedAt;
      this.entire = entire;
      const last = all.at(-1);
      const base = entire || !last ? null : cursorOf(last);
      if (entire) this.coverage.clear();
      else if (!older) {
        // Too much happened to know what is below. Start over from here.
        this.coverage.clear();
        this.base = base;
      } else if (!previous || (base && Date.parse(base.at ?? '') < Date.parse(previous.at ?? '')))
        this.base = base;

      const current = this.rows;
      const below = (row: Conversation) =>
        !entire && (!row.last_message_at || (base !== null && past(row, base, false)));
      const merged = mergeConversationRows(
        [
          ...mergeConversationSnapshot(
            current.filter((row) => !below(row)),
            all,
            baseline
          ),
          ...(older ? current.filter(below) : []),
        ],
        older ?? [],
        baseline
      );
      // The open chat stays even if the list no longer includes it.
      const active = current.find((row) => row.id === this.activeId);
      if (active && !merged.some((row) => row.id === active.id))
        merged.push(active);
      this.settled = true;
      this.setConversations(merged, { loaded: true, failed: false });
      this.ensureView();
    } catch (error) {
      if (signal.aborted) return;
      logFailure('Failed to fetch conversations:', error);
      this.commit({ failed: true });
    }
  }

  // --- Chats that did not fit -----------------------------------------

  /** The first rows of these filters, if they have not been asked for. */
  private ensureView(pause = 0) {
    clearTimeout(this.pageTimer);
    const { view } = this.state;
    const key = viewKey(view);
    if (!this.settled || this.whole || key === EVERYTHING || this.coverage.has(key))
      return;
    if (pause) this.pageTimer = setTimeout(this.loadMore, pause);
    else this.loadMore();
  }

  /** The next rows of the current filters, below the ones already here. */
  loadMore = () => {
    if (!this.settled || this.whole || this.paging || this.depth === 'preview') return;
    const { view, hasAi } = this.state;
    const key = viewKey(view);
    const read = this.coverage.get(key);
    if (read?.done) return;
    if (view.queue === 'ai' && !hasAi) {
      this.publish();
      return;
    }
    const page = new AbortController();
    // `stop` aborts it too.
    const { signal } = page;
    this.paging = page;
    const baseline = this.rows;
    // What is above the base is here already, whatever the filters.
    const after = read ? read.cursor : view.oldestFirst ? null : this.base;
    this.commit({ loadingMore: true, moreFailed: false });
    void viewPage(this.client, view, after, signal)
      .then((rows) => {
        if (signal.aborted) return;
        const last = rows.at(-1);
        this.coverage.set(key, {
          cursor: last ? cursorOf(last) : after,
          done: rows.length < VIEW_PAGE,
        });
        this.paging = null;
        this.setConversations(
          mergeConversationRows(this.rows, rows, baseline),
          { loadingMore: false }
        );
      })
      .catch((error) => {
        if (signal.aborted) return;
        logFailure('Failed to fetch more conversations:', error);
        this.paging = null;
        this.commit({ loadingMore: false, moreFailed: true });
      });
  };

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
        logFailure('Failed to hydrate conversation:', error);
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
      // One from further down that changes without moving up has no place in
      // what the list shows: it comes with its page.
      if (!this.whole && this.base && past(row, this.base, false)) return;
      if (event.eventType === 'INSERT') this.addConversation(row);
      this.bringIn(row.id);
    } else if (event.eventType === 'UPDATE')
      this.patchConversation(row.id, (current) =>
        mergeUnreadState(current, { ...current, ...row })
      );
    this.checkThread(row as RowWithLastMessage);
  };

  /**
   * A chat that was not here. A few can be read one by one, at once; a
   * broadcast moves hundreds, and then they come together.
   */
  private bringIn(id: string) {
    const now = Date.now();
    this.hydrations = this.hydrations.filter((at) => now - at < CATCH_UP_MS);
    if (this.hydrations.length < HYDRATIONS) {
      this.hydrations.push(now);
      void this.hydrate(id);
      return;
    }
    this.catchUpTimer ??= setTimeout(() => {
      this.catchUpTimer = undefined;
      void this.refresh();
    }, CATCH_UP_MS);
  }

  /**
   * The chat row names its last message. When the open thread still does not
   * have it after a moment, its event was lost: read the thread again.
   */
  private checkThread(row: RowWithLastMessage) {
    const newest = row.last_inbox_message_id;
    const missing = () => {
      const thread = this.state.threads.get(row.id);
      return (
        !!newest &&
        row.id === this.activeId &&
        newest !== this.askedThread &&
        !!thread?.loaded &&
        !thread.messages.some((message) => message.id === newest)
      );
    };
    if (!missing()) return;
    clearTimeout(this.threadTimer);
    this.threadTimer = setTimeout(() => {
      if (!missing()) return;
      this.askedThread = newest!;
      this.resyncThread();
    }, REALTIME_GRACE_MS);
  }

  /**
   * What the pulse found against what is here. With Realtime working, what
   * changed has arrived or is about to; whatever is still missing after a
   * moment was lost.
   */
  reconcile = (pulse: InboxPulse) => {
    this.commit({ queueCounts: this.whole ? null : pulse.queues });
    for (const row of pulse.rows) this.checkThread(row);
    if (!this.settled || this.since === null) return;
    if (pulse.more && !pulse.initial) {
      void this.refresh('full');
      return;
    }
    const missed = () => {
      const known = new Map(this.rows.map((row) => [row.id, row.updated_at]));
      return pulse.rows.filter(({ id, updated_at }) => {
        const at = Date.parse(updated_at);
        const mine = known.get(id);
        return (
          at > this.since! &&
          !this.reported.has(`${id}:${updated_at}`) &&
          (!mine || Date.parse(mine) < at)
        );
      });
    };
    if (!missed().length) return;
    clearTimeout(this.missedTimer);
    this.missedTimer = setTimeout(
      () => {
        const rows = missed();
        for (const { id, updated_at } of rows)
          this.reported.add(`${id}:${updated_at}`);
        if (rows.length) void this.refresh();
      },
      this.state.realtimeConnected ? REALTIME_GRACE_MS : 0
    );
  };

  /** Counters and previews read by the shared unread total. */
  applySnapshot = (rows: UnreadState[]) => {
    const incoming = new Map(rows.map((row) => [row.id, row]));
    let changed = false;
    const next = this.rows.map((row) => {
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
    // A chat whose INSERT was lost. Ask once; a refresh brings it in. When not
    // every chat fits here, not having one means nothing.
    if (this.settled && this.whole) {
      const unknown = [...incoming.keys()].filter(
        (id) => !this.reported.has(id)
      );
      for (const id of unknown) this.reported.add(id);
      if (unknown.length) void this.refresh();
    }
  };

  resync = (kind: Refresh = 'changes') => {
    void this.refresh(kind);
    if (this.state.moreFailed) this.loadMore();
    this.set({ resyncToken: this.state.resyncToken + 1 });
  };
  resyncThread = () =>
    this.set({ resyncToken: this.state.resyncToken + 1 });

  // --- View ----------------------------------------------------------

  setView = (patch: Partial<InboxView>) => {
    const before = this.state.view;
    const view = { ...before, ...patch };
    if (viewKey(view) !== viewKey(before)) {
      this.paging?.abort();
      this.paging = null;
      this.publish({ view, loadingMore: false, moreFailed: false });
      this.ensureView(view.search !== before.search ? SEARCH_PAUSE_MS : 0);
    } else this.commit({ view });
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
    if (!id) {
      this.publish();
      return;
    }
    const threads = new Map(this.state.threads);
    const thread = threads.get(id) ?? EMPTY_THREAD;
    threads.delete(id);
    threads.set(id, thread);
    this.setThreads(threads);
    this.publish({ activeThread: id });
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
