'use client';

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/client';
import type { Message } from '@/types';
import { mergeMessageSnapshot, messagesBefore } from '@/lib/inbox/messages';
import { isOutgoing } from '@/lib/inbox/outgoing';
import type { ThreadPage } from '@/lib/inbox/store';

/** A screenful several times over, and a single request on opening a chat. */
export const MESSAGE_PAGE = 100;

/** `created_at` and `id` come from a stored row, never from what was typed. */
const before = (row: Message) =>
  `created_at.lt.${row.created_at},and(created_at.eq.${row.created_at},id.lt.${row.id})`;

async function newestPage(
  client: SupabaseClient,
  conversationId: string,
  signal: AbortSignal,
  cursor?: Message
): Promise<Message[]> {
  let query = client
    .from('messages')
    .select('*')
    .eq('conversation_id', conversationId)
    .abortSignal(signal)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(MESSAGE_PAGE);
  if (cursor) query = query.or(before(cursor));
  const { data, error } = await query;
  if (error) throw error;
  return data ?? [];
}

/** What the rest of the thread would have told about the part not loaded. */
async function describeOlder(
  client: SupabaseClient,
  conversationId: string,
  signal: AbortSignal,
  rows: Message[]
): Promise<ThreadPage> {
  const customer = rows.filter((row) => row.sender_type === 'customer');
  const oldest = rows[rows.length - 1];
  const [unread, last] = await Promise.all([
    // With none from the customer, nothing says how far the unread ones go.
    customer.length === 0 || customer.at(-1)?.inbox_unread === true
      ? client
          .from('messages')
          .select('id')
          .eq('conversation_id', conversationId)
          .eq('inbox_unread', true)
          .or(before(oldest))
          .abortSignal(signal)
      : null,
    customer.length === 0
      ? client
          .from('messages')
          .select('created_at')
          .eq('conversation_id', conversationId)
          .eq('sender_type', 'customer')
          .order('created_at', { ascending: false })
          .limit(1)
          .abortSignal(signal)
      : null,
  ]);
  if (unread?.error) throw unread.error;
  if (last?.error) throw last.error;
  return {
    hasOlder: true,
    olderUnread: unread?.data?.map((row) => row.id as string) ?? [],
    lastCustomerAt: (last?.data?.[0]?.created_at as string | undefined) ?? null,
  };
}

/**
 * Reads the newest messages of the open chat, again on every resync, and the
 * earlier ones a page at a time when asked.
 */
export function useMessageSync(
  conversationId: string | undefined,
  messages: Message[],
  onLoaded: (
    id: string,
    rows: Message[],
    baseline: Message[],
    page?: ThreadPage
  ) => void,
  resyncToken: number,
  onOlder?: (id: string, rows: Message[], hasOlder: boolean) => void,
  /** `messages` come from an earlier read, not only from live events. */
  loaded = false
) {
  const latest = useRef({ messages, onLoaded, onOlder, loaded });
  useLayoutEffect(() => {
    latest.current = { messages, onLoaded, onOlder, loaded };
  });
  const runner = useRef<{ request: () => void } | null>(null);
  const [status, setStatus] = useState<{
    id?: string;
    syncing: boolean;
    error: boolean;
  }>({ syncing: false, error: false });
  const [older, setOlder] = useState<{
    id?: string;
    loading: boolean;
    error: boolean;
  }>({ loading: false, error: false });

  useEffect(() => {
    if (!conversationId) return;
    let disposed = false;
    let active = false;
    let pending = false;
    const supabase = createClient();
    const abortController = new AbortController();

    const request = async () => {
      if (disposed) return;
      if (active) {
        pending = true;
        return;
      }
      active = true;
      try {
        do {
          pending = false;
          setStatus({ id: conversationId, syncing: true, error: false });
          const baseline = latest.current.messages;
          try {
            const { signal } = abortController;
            const known = latest.current.loaded
              ? baseline.filter((row) => !isOutgoing(row))
              : [];
            const knownIds = new Set(known.map((row) => row.id));
            const oldestKnown = known[0];
            const data: Message[] = [];
            let full: boolean;
            for (;;) {
              const page = await newestPage(
                supabase,
                conversationId,
                signal,
                data.at(-1)
              );
              if (disposed) return;
              data.push(...page);
              full = page.length >= MESSAGE_PAGE;
              // One page, unless so much arrived meanwhile that it would
              // leave a gap with what was already loaded. A live message
              // newer than the gap does not close it, so dates do not tell.
              const oldest = page.at(-1);
              if (
                !full ||
                !oldest ||
                !oldestKnown ||
                knownIds.has(oldest.id) ||
                Date.parse(oldest.created_at) <=
                  Date.parse(oldestKnown.created_at)
              )
                break;
            }
            const page = full
              ? await describeOlder(supabase, conversationId, signal, data)
              : undefined;
            if (disposed) return;
            latest.current.onLoaded(conversationId, data, baseline, page);
            // A queued query can start before React commits this result.
            // Give it the same baseline the parent is about to render.
            const { messages: current } = latest.current;
            latest.current.messages = mergeMessageSnapshot(
              current,
              full ? [...messagesBefore(current, data), ...data] : data,
              baseline
            );
            latest.current.loaded = true;
            setStatus({ id: conversationId, syncing: true, error: false });
          } catch (error) {
            if (disposed) return;
            console.error('Failed to fetch messages:', error);
            setStatus({ id: conversationId, syncing: true, error: true });
          }
        } while (pending && !disposed);
      } finally {
        active = false;
        if (!disposed) setStatus((prev) => ({ ...prev, syncing: false }));
      }
    };
    const controller = {
      request: () => {
        void request();
      },
    };
    runner.current = controller;
    controller.request();
    return () => {
      disposed = true;
      abortController.abort();
      if (runner.current === controller) runner.current = null;
    };
  }, [conversationId]);

  const tokenRef = useRef(resyncToken);
  useEffect(() => {
    if (tokenRef.current === resyncToken) return;
    tokenRef.current = resyncToken;
    runner.current?.request();
  }, [resyncToken]);

  const retry = useCallback(() => runner.current?.request(), []);

  const loadingOlder = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      loadingOlder.current?.abort();
      loadingOlder.current = null;
    },
    [conversationId]
  );
  const loadOlder = useCallback(async () => {
    const oldest = latest.current.messages.find((row) => !isOutgoing(row));
    if (!conversationId || !oldest || loadingOlder.current) return;
    const controller = new AbortController();
    loadingOlder.current = controller;
    setOlder({ id: conversationId, loading: true, error: false });
    let error = false;
    try {
      const rows = await newestPage(
        createClient(),
        conversationId,
        controller.signal,
        oldest
      );
      if (controller.signal.aborted) return;
      latest.current.onOlder?.(
        conversationId,
        rows,
        rows.length >= MESSAGE_PAGE
      );
    } catch (reason) {
      if (controller.signal.aborted) return;
      console.error('Failed to fetch earlier messages:', reason);
      error = true;
    }
    loadingOlder.current = null;
    setOlder({ id: conversationId, loading: false, error });
  }, [conversationId]);

  return {
    syncing: status.id === conversationId && status.syncing,
    error: status.id === conversationId && status.error,
    retry,
    loadOlder,
    loadingOlder: older.id === conversationId && older.loading,
    olderError: older.id === conversationId && older.error,
  };
}
