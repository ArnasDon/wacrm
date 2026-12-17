'use client';

import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { usePathname } from 'next/navigation';
import { useAuth } from '@/hooks/use-auth';
import { useRealtime } from '@/hooks/use-realtime';
import { useWorkspacePermissions } from '@/hooks/use-workspace-permissions';
import {
  INBOX_READ_EVENT,
  INBOX_SNAPSHOT_EVENT,
  subscribeInboxRecovery,
  type InboxReadReceipt,
} from '@/lib/inbox/read-queue';
import { forgetOtherWork } from '@/lib/inbox/draft-storage';
import { latestPulse, subscribePulse } from '@/lib/inbox/pulse';
import { InboxStore, type InboxState } from '@/lib/inbox/store';
import { mergeUnreadState, type UnreadState } from '@/lib/inbox/unread';
import { createClient } from '@/lib/supabase/client';
import type { Tag } from '@/types';

const Context = createContext<InboxStore | null>(null);

/** Null until the account is known and may read conversations. */
export const useInboxStore = () => useContext(Context);

/** One slice of the inbox; re-renders only when that slice changes. */
export function useInboxSlice<T>(
  store: InboxStore,
  select: (state: InboxState) => T
): T {
  const read = () => select(store.getState());
  return useSyncExternalStore(store.subscribe, read, read);
}

/**
 * Keeps the inbox alive above the routes: leaving the screen and coming back
 * shows the same list, and messages keep arriving meanwhile.
 */
export function InboxDataProvider({ children }: { children: ReactNode }) {
  const { user, accountId, loading } = useAuth();
  const { can } = useWorkspacePermissions();
  const resolvedScope = user && accountId ? `${user.id}:${accountId}` : null;
  const [scope, setScope] = useState<string | null>(resolvedScope);
  const [allowed, setAllowed] = useState(false);
  // A transient profile/session refresh must not discard the inbox.
  // A confirmed account change/sign-out must discard its private cache.
  if (user && scope && !resolvedScope && !scope.startsWith(`${user.id}:`))
    setScope(null);
  if (resolvedScope && resolvedScope !== scope) setScope(resolvedScope);
  if (!user && !loading && scope) setScope(null);
  const access = can('conversations.read');
  if (resolvedScope && allowed !== access) setAllowed(access);

  const store = useMemo(
    () =>
      scope && allowed
        ? new InboxStore(
            scope.slice(scope.indexOf(':') + 1),
            createClient(),
            scope.slice(0, scope.indexOf(':'))
          )
        : null,
    [scope, allowed]
  );
  // Drafts outlive a reload, not the session nor a change of user or account.
  useEffect(() => {
    if (resolvedScope) forgetOtherWork(resolvedScope);
    else if (!user && !loading) forgetOtherWork(null);
  }, [resolvedScope, user, loading]);
  return (
    <Context.Provider value={store}>
      {store && <InboxSync key={scope} store={store} />}
      {children}
    </Context.Provider>
  );
}

const META_STALE_MS = 60_000;
/** Screens that can change contacts, tags, stages, the connection or the AI. */
const EDITS_INBOX_DATA =
  /^\/(contacts|pipelines|settings|agents|automations)(\/|$)/;

/** Headless: loads the store and applies what Realtime delivers to it. */
function InboxSync({ store }: { store: InboxStore }) {
  const { user } = useAuth();
  const userId = user?.id;
  const { can } = useWorkspacePermissions();
  const readPipeline = can('pipeline.read');
  const pathname = usePathname();
  const onInbox = pathname === '/inbox' || pathname.startsWith('/inbox/');

  // Elsewhere, wait until that screen has settled before preloading.
  const [idle, setIdle] = useState(false);
  const [visited, setVisited] = useState(onInbox);
  if (onInbox && !visited) setVisited(true);
  const active = visited || idle;
  useEffect(() => {
    // Safari has no requestIdleCallback.
    const timer = setTimeout(() => setIdle(true), 1500);
    return () => clearTimeout(timer);
  }, []);

  const metaAt = useRef(0);
  /** Contacts whose stage has been asked for. */
  const askedStages = useRef(new Set<string>());
  const syncStages = useRef(() => {});
  const loadMeta = useRef<(force?: boolean) => void>(() => {});
  useEffect(() => {
    if (!active) return;
    // Outside the inbox the first page is enough: it opens with something to
    // show, and the rest is read if it is opened.
    store.start(visited ? 'window' : 'preview');
    const aborter = new AbortController();
    loadMeta.current = (force) => {
      if (!force && Date.now() - metaAt.current < META_STALE_MS) return;
      metaAt.current = Date.now();
      void loadInboxMeta(store, aborter.signal);
    };
    loadMeta.current(true);
    void store.refresh();
    const recover = subscribeInboxRecovery(() => {
      store.resync();
      loadMeta.current();
    });
    const acknowledge = (event: Event) => {
      const receipt = (event as CustomEvent<InboxReadReceipt>).detail;
      store.patchConversation(receipt.conversation_id, (row) =>
        mergeUnreadState(row, {
          ...row,
          unread_count: receipt.unread_count,
          unread_revision: receipt.unread_revision,
        })
      );
      store.acknowledgeMessages(
        receipt.conversation_id,
        receipt.acknowledged_ids
      );
    };
    const known = latestPulse(`${userId}:${store.accountId}`);
    if (known) store.reconcile(known);
    const stopPulse = subscribePulse(store.reconcile);
    const snapshot = (event: Event) =>
      store.applySnapshot((event as CustomEvent<UnreadState[]>).detail);
    window.addEventListener(INBOX_READ_EVENT, acknowledge);
    window.addEventListener(INBOX_SNAPSHOT_EVENT, snapshot);
    return () => {
      recover();
      stopPulse();
      window.removeEventListener(INBOX_READ_EVENT, acknowledge);
      window.removeEventListener(INBOX_SNAPSHOT_EVENT, snapshot);
      aborter.abort();
      store.stop();
    };
  }, [store, active, visited, readPipeline, userId]);

  // The stage of each client in the list, asked for as they come in. Before
  // the effect below, which asks for them again after a visit to Pipelines.
  const conversations = useInboxSlice(store, (state) => state.conversations);
  useEffect(() => {
    if (!active) return;
    if (!readPipeline) {
      store.set({ stages: new Map() });
      return;
    }
    syncStages.current = () => {
      const asked = askedStages.current;
      const contacts = store.getState().conversations.map((row) => row.contact_id);
      const ids = [...new Set(contacts)].filter((id) => id && !asked.has(id));
      if (!ids.length) return;
      for (const id of ids) asked.add(id);
      void loadStages(store, ids).then((ok) => {
        if (!ok) for (const id of ids) asked.delete(id);
      });
    };
    syncStages.current();
  }, [store, active, readPipeline, conversations]);

  const previousPath = useRef(pathname);
  useEffect(() => {
    const previous = previousPath.current;
    previousPath.current = pathname;
    if (!active || previous === pathname) return;
    if (EDITS_INBOX_DATA.test(previous) && !EDITS_INBOX_DATA.test(pathname)) {
      void store.refresh('top');
      loadMeta.current(true);
      askedStages.current.clear();
      syncStages.current();
    } else if (onInbox && !previous.startsWith('/inbox')) loadMeta.current();
  }, [store, active, onInbox, pathname]);

  // The list takes the companies from the chats, unless they are not all here.
  const partial = useInboxSlice(store, (state) => state.queueCounts !== null);
  useEffect(() => {
    if (!visited || !partial) return;
    const aborter = new AbortController();
    void createClient()
      .rpc('inbox_companies')
      .abortSignal(aborter.signal)
      .then(({ data }) => {
        if (!aborter.signal.aborted && Array.isArray(data))
          store.set({ companies: data as string[] });
      });
    return () => aborter.abort();
  }, [store, visited, partial]);

  const conversationId = useInboxSlice(store, (state) => state.activeThread);
  const { isConnected } = useRealtime({
    conversationId,
    onMessageEvent: store.onMessageEvent,
    onConversationEvent: store.onConversationEvent,
    onMessageGap: store.resyncThread,
    enabled: active,
  });
  useEffect(() => {
    store.set({ realtimeConnected: isConnected });
  }, [store, isConnected]);

  return null;
}

/** What the list shows around each chat. Every part fails on its own. */
async function loadInboxMeta(store: InboxStore, signal: AbortSignal) {
  const client = createClient();
  const { accountId } = store;
  const apply = (patch: Partial<InboxState>) => {
    if (!signal.aborted) store.set(patch);
  };
  await Promise.allSettled([
    client
      .from('profiles')
      .select('user_id, full_name')
      .eq('account_id', accountId)
      .abortSignal(signal)
      .then(({ data }) => {
        if (data)
          apply({
            agents: new Map(
              data.map((row) => [
                row.user_id as string,
                (row.full_name as string | null) ?? '',
              ])
            ),
          });
      }),
    client
      .from('tags')
      .select('*')
      .order('name')
      .abortSignal(signal)
      .then(({ data }) => {
        if (data) apply({ tags: data as Tag[] });
      }),
    // Not its settings but whether it answers: an active automation keeps it
    // quiet in every chat.
    fetch('/api/ai/status', { cache: 'no-store', signal })
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => apply({ hasAi: data?.state === 'active' })),
    client
      .rpc('get_whatsapp_connection_status', { target_account_id: accountId })
      .abortSignal(signal)
      .then(({ data, error }) => {
        if (!error) apply({ whatsappConnected: data === 'connected' });
      }),
  ]);
}

/** The stage of the newest deal of each contact, by name. False if it failed. */
async function loadStages(store: InboxStore, contactIds: string[]) {
  const { data, error } = await createClient().rpc('contact_stages', {
    p_contact_ids: contactIds,
  });
  if (error) return false;
  const stages = new Map(store.getState().stages);
  for (const id of contactIds) stages.delete(id);
  for (const [id, stage] of Object.entries((data ?? {}) as Record<string, string>))
    stages.set(id, stage);
  store.set({ stages });
  return true;
}
