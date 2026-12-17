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
  const loadMeta = useRef<(force?: boolean) => void>(() => {});
  useEffect(() => {
    if (!active) return;
    store.start();
    const aborter = new AbortController();
    loadMeta.current = (force) => {
      if (!force && Date.now() - metaAt.current < META_STALE_MS) return;
      metaAt.current = Date.now();
      void loadInboxMeta(store, readPipeline, aborter.signal);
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
    const snapshot = (event: Event) =>
      store.applySnapshot((event as CustomEvent<UnreadState[]>).detail);
    window.addEventListener(INBOX_READ_EVENT, acknowledge);
    window.addEventListener(INBOX_SNAPSHOT_EVENT, snapshot);
    return () => {
      recover();
      window.removeEventListener(INBOX_READ_EVENT, acknowledge);
      window.removeEventListener(INBOX_SNAPSHOT_EVENT, snapshot);
      aborter.abort();
      store.stop();
    };
  }, [store, active, readPipeline]);

  const previousPath = useRef(pathname);
  useEffect(() => {
    const previous = previousPath.current;
    previousPath.current = pathname;
    if (!active || previous === pathname) return;
    if (EDITS_INBOX_DATA.test(previous) && !EDITS_INBOX_DATA.test(pathname)) {
      void store.refresh('full');
      loadMeta.current(true);
    } else if (onInbox && !previous.startsWith('/inbox')) loadMeta.current();
  }, [store, active, onInbox, pathname]);

  const { isConnected } = useRealtime({
    channelName: 'inbox-realtime',
    onMessageEvent: store.onMessageEvent,
    onConversationEvent: store.onConversationEvent,
    enabled: active,
  });
  useEffect(() => {
    store.set({ realtimeConnected: isConnected });
  }, [store, isConnected]);

  return null;
}

/** What the list shows around each chat. Every part fails on its own. */
async function loadInboxMeta(
  store: InboxStore,
  readPipeline: boolean,
  signal: AbortSignal
) {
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
    readPipeline
      ? client
          .from('deals')
          .select('contact_id, stage:pipeline_stages(name)')
          .eq('account_id', accountId)
          .order('updated_at', { ascending: false })
          .abortSignal(signal)
          .then(({ data }) => {
            if (!data) return;
            const latest = new Map<string, string>();
            for (const row of data) {
              const stage = row.stage as unknown as { name: string } | null;
              if (row.contact_id && stage?.name && !latest.has(row.contact_id))
                latest.set(row.contact_id, stage.name);
            }
            apply({ stages: latest });
          })
      : apply({ stages: new Map() }),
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
