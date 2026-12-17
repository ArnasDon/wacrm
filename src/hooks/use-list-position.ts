'use client';

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { InboxStore, InboxView } from '@/lib/inbox/store';
import type { Conversation } from '@/types';

const ROW = '[data-conversation-id]';
/** Rows mounted at first, and added when the end comes near. */
const CHUNK = 40;
const AHEAD_PX = 1500;

/**
 * Mount the list in chunks as it is scrolled (hundreds of rows at once block a
 * phone for a quarter of a second) and keep the agent's place in it: after
 * visiting another screen or a chat, and when a new message moves a chat to
 * the top while they are further down. Safari has no native scroll anchoring.
 */
export function useListPosition(
  store: InboxStore,
  view: InboxView,
  rows: Conversation[],
  activeConversationId: string | null
) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const shownView = useRef(view);
  /** On screen with its place already restored. */
  const live = useRef(false);
  const [mounted, setMounted] = useState(() => {
    const first = store.listPosition?.rows[0]?.id;
    return CHUNK + Math.max(0, rows.findIndex((row) => row.id === first));
  });
  const [mountedView, setMountedView] = useState(view);
  if (mountedView !== view) {
    setMountedView(view);
    setMounted(CHUNK);
  }
  const shown = useMemo(() => rows.slice(0, mounted), [rows, mounted]);

  const remember = useCallback(() => {
    const viewport = viewportRef.current;
    // Hidden behind an open chat on a phone: keep the last real position.
    if (!viewport || viewport.clientHeight === 0) return;
    const box = viewport.getBoundingClientRect();
    const nodes = [...viewport.querySelectorAll<HTMLElement>(ROW)];
    let low = 0;
    let high = nodes.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (nodes[middle].getBoundingClientRect().bottom <= box.top)
        low = middle + 1;
      else high = middle;
    }
    store.saveListPosition({
      top: viewport.scrollTop,
      rows: nodes.slice(low, low + 5).map((node) => ({
        id: node.dataset.conversationId!,
        offset: node.getBoundingClientRect().top - box.top,
      })),
    });
  }, [store]);

  const frame = useRef(0);
  const onScroll = useCallback(() => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      remember();
      const viewport = viewportRef.current;
      if (
        viewport &&
        viewport.clientHeight > 0 &&
        viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop <
          AHEAD_PX
      )
        setMounted((count) => (count < rows.length ? count + CHUNK : count));
    });
  }, [remember, rows.length]);

  // More rows came for someone already at the end, where there is nothing left
  // to scroll that would mount them.
  useEffect(() => onScroll(), [onScroll]);

  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || viewport.clientHeight === 0 || shown.length === 0) {
      live.current = false;
      return;
    }
    const changedView = shownView.current !== view;
    shownView.current = view;
    const saved = store.listPosition;
    if (changedView) viewport.scrollTop = 0;
    else if (saved && saved.top > 2) {
      const top = viewport.getBoundingClientRect().top;
      // How far each remembered row moved within the list, scrolling aside.
      const shifts = saved.rows
        .map(({ id, offset }) => {
          const node = viewport.querySelector<HTMLElement>(
            `[data-conversation-id="${CSS.escape(id)}"]`
          );
          return (
            node &&
            node.getBoundingClientRect().top -
              top -
              offset +
              viewport.scrollTop -
              saved.top
          );
        })
        .filter((shift) => shift !== null)
        .sort((a, b) => a - b);
      // The median ignores a chat that itself moved to the top.
      const shift = shifts[Math.floor(shifts.length / 2)] ?? 0;
      // Writing scrollTop stops a flick on iOS: only when it is needed.
      if (!live.current) viewport.scrollTop = saved.top + shift;
      else if (Math.abs(shift) >= 1) viewport.scrollTop += shift;
    }
    live.current = true;
    remember();
  }, [store, view, shown, activeConversationId, remember]);

  useLayoutEffect(() => () => cancelAnimationFrame(frame.current), []);

  return { viewportRef, onScroll, shown };
}
