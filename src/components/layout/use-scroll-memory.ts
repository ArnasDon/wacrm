'use client';

import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';

/** How long a screen may take to show enough content to scroll back. */
const RESTORE_MS = 3_000;

/**
 * Back and forward return to where each screen was; a new visit starts at the
 * top (MOB-009). The browser only does this for the document, and here the
 * element that scrolls is `main`.
 */
export function useScrollMemory(ref: RefObject<HTMLElement | null>, pathname: string, ready: boolean) {
  const positions = useRef(new Map<string, number>());
  const current = useRef(pathname);
  const returning = useRef(false);
  const restoring = useRef(false);
  const stopRestoring = useRef<() => void>(() => {});

  useEffect(() => {
    const main = ref.current;
    if (!ready || !main) return;
    const remember = () => {
      if (!restoring.current) positions.current.set(current.current, main.scrollTop);
    };
    const markReturn = () => {
      // With the screen at hand, the router may have painted it before this
      // listener gets its turn: it is too late to announce the return.
      if (current.current === window.location.pathname) {
        stopRestoring.current();
        stopRestoring.current = scrollBack(main, positions.current.get(current.current) ?? 0, restoring);
      } else returning.current = true;
    };
    main.addEventListener('scroll', remember, { passive: true });
    window.addEventListener('popstate', markReturn);
    return () => {
      main.removeEventListener('scroll', remember);
      window.removeEventListener('popstate', markReturn);
    };
  }, [ref, ready]);

  useLayoutEffect(() => {
    const main = ref.current;
    if (!main || current.current === pathname) return;
    current.current = pathname;
    const target = returning.current ? positions.current.get(pathname) ?? 0 : 0;
    returning.current = false;
    stopRestoring.current = scrollBack(main, target, restoring);
    return () => stopRestoring.current();
  }, [ref, pathname]);
}

/** Scrolls to `target`, waiting if the list is still loading. Returns how to give up. */
function scrollBack(main: HTMLElement, target: number, restoring: RefObject<boolean>): () => void {
  const apply = () => {
    main.scrollTop = target;
    return Math.abs(main.scrollTop - target) <= 1;
  };
  if (apply()) return () => {};

  // Try again as it grows, unless the person starts moving on their own.
  restoring.current = true;
  const stop = () => {
    restoring.current = false;
    observer.disconnect();
    clearTimeout(timer);
    for (const event of ['wheel', 'touchstart', 'keydown']) main.removeEventListener(event, stop);
  };
  const observer = new MutationObserver(() => { if (apply()) stop(); });
  observer.observe(main, { childList: true, subtree: true });
  const timer = setTimeout(stop, RESTORE_MS);
  for (const event of ['wheel', 'touchstart', 'keydown']) main.addEventListener(event, stop, { passive: true });
  return stop;
}
