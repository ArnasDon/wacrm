'use client';

import { useEffect, useRef } from 'react';

// Back closes what is open on a phone before leaving the screen. Each open
// layer (sheet, profile, viewer) has a history entry on top of the screen's.
//
// Closing a layer by hand does not go back by itself: `history.back()` is
// asynchronous and would cancel a navigation started by the same tap. Its
// entry stays, the next layer uses it again, and a Back that lands under it
// with nothing to close goes on to what the person wanted.

interface EntryState {
  /** Layers this entry stands for. */
  wacrmLayers?: number;
  /** The screen entry they were opened on. */
  wacrmScreen?: string;
}

const PHONE = '(max-width: 63.99rem)';
const layers: { close: () => void }[] = [];
let here: EntryState = {};
let listening = false;

const read = (): EntryState => window.history.state ?? {};

function onPopState() {
  const from = here;
  here = read();
  const depth = here.wacrmLayers ?? 0;
  if (layers.length > depth) {
    for (const layer of layers.splice(depth).reverse()) layer.close();
  } else if (
    from.wacrmScreen &&
    from.wacrmScreen === here.wacrmScreen &&
    (from.wacrmLayers ?? 0) > depth
  )
    window.history.back();
}

function enter(layer: { close: () => void }) {
  layers.push(layer);
  const state = read();
  if ((state.wacrmLayers ?? 0) < layers.length) {
    const wacrmScreen = state.wacrmScreen ?? crypto.randomUUID();
    // A copy of the entry, the router's own state included: to the router it
    // is the same screen.
    if (!state.wacrmScreen)
      window.history.replaceState({ ...state, wacrmScreen }, '');
    window.history.pushState(
      { ...state, wacrmScreen, wacrmLayers: layers.length },
      ''
    );
  }
  here = read();
}

export function useBackToClose(open: boolean, close: () => void) {
  const latest = useRef(close);
  useEffect(() => {
    latest.current = close;
  });
  useEffect(() => {
    if (listening) return;
    listening = true;
    here = read();
    window.addEventListener('popstate', onPopState);
  }, []);
  useEffect(() => {
    if (!open || !window.matchMedia(PHONE).matches) return;
    const layer = { close: () => latest.current() };
    enter(layer);
    return () => {
      const index = layers.indexOf(layer);
      if (index >= 0) layers.splice(index, 1);
    };
  }, [open]);
}
