"use client";

import { useSyncExternalStore } from "react";

function subscribe(onChange: () => void) {
  window.addEventListener("online", onChange);
  window.addEventListener("offline", onChange);
  return () => {
    window.removeEventListener("online", onChange);
    window.removeEventListener("offline", onChange);
  };
}

/** False only when the device says it has no connection at all. */
export const useOnline = () =>
  useSyncExternalStore(subscribe, () => navigator.onLine, () => true);
