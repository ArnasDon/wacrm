"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { writeBrowserNotifyPref, readBrowserNotifyPref } from "@/lib/notifications/browser-notify";

function keyBytes(key: string) {
  const b64 = (key + "=".repeat((4 - (key.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

async function subscribe(): Promise<boolean> {
  const key = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  if (!key || !("serviceWorker" in navigator) || !("PushManager" in window)) return false;
  await navigator.serviceWorker.register("/sw.js");
  const reg = await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription())
    ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) }));
  const res = await fetch("/api/push", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(sub),
  });
  return res.ok;
}

/** Asks once per device to turn notifications on, and keeps the push subscription fresh. */
export function PushSetup() {
  const [ask, setAsk] = useState(false);

  useEffect(() => {
    if (!("Notification" in window)) return;
    if (Notification.permission === "default") void Promise.resolve().then(() => setAsk(true));
    else if (Notification.permission === "granted") {
      void subscribe().then((ok) => {
        if (ok === readBrowserNotifyPref()) writeBrowserNotifyPref(!ok);
      }).catch(console.warn);
    }
  }, []);

  const enable = async () => {
    if ((await Notification.requestPermission()) !== "granted") return setAsk(false);
    setAsk(false);
    const pushed = await subscribe().catch(() => false);
    // With push active the service worker alerts; the tab alert would duplicate it.
    writeBrowserNotifyPref(!pushed);
    if (pushed) toast.success("Notifications are on for this device");
    else toast.info("Notifications are on while the app is open");
  };

  if (!ask) return null;
  return (
    <button type="button" onClick={enable} className="mb-3 w-full rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground">
      Tap to turn on notifications for new messages
    </button>
  );
}
