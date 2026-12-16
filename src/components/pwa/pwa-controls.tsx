"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Bell, Download, ChevronRight } from "lucide-react";
import { getDevicePush, PUSH_DEVICE_SCOPE, revokeDevicePush, supportsPush } from "@/lib/push/device";
import { useAuth } from "@/hooks/use-auth";

interface InstallPrompt extends Event {
  prompt(): Promise<{ outcome: "accepted" | "dismissed" }>;
}

let pendingInstall: InstallPrompt | null = null;

export function PwaServiceWorker() {
  const { user, loading, accountId } = useAuth();

  // The installed app paints the system bars with theme-color. Follow the
  // mode chosen in WACRM, which can differ from the device's.
  useEffect(() => {
    const paint = () => {
      const color = getComputedStyle(document.body).backgroundColor;
      document.querySelectorAll('meta[name="theme-color"]').forEach((meta) => meta.setAttribute("content", color));
    };
    paint();
    const observer = new MutationObserver(paint);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-mode"] });
    return () => observer.disconnect();
  }, []);

  // A session that ends without the sign-out button (revoked elsewhere,
  // expired) must not keep delivering this user's alerts to the device.
  const hadUser = useRef(false);
  useEffect(() => {
    if (user) hadUser.current = true;
    else if (!loading && hadUser.current) {
      hadUser.current = false;
      void revokeDevicePush().catch(() => {});
    }
  }, [user, loading]);

  useEffect(() => {
    if (!user || !accountId || !window.isSecureContext || !("serviceWorker" in navigator)) return;
    const rememberInstall = (event: Event) => {
      event.preventDefault();
      pendingInstall = event as InstallPrompt;
      window.dispatchEvent(new Event("wacrm:install-available"));
    };
    window.addEventListener("beforeinstallprompt", rememberInstall);
    void navigator.serviceWorker.register("/wacrm-sw.js", { scope: "/", updateViaCache: "none" }).then(async () => {
      if (!supportsPush()) return;
      const device = await getDevicePush();
      if (device && localStorage.getItem(PUSH_DEVICE_SCOPE) !== `${user.id}:${accountId}`) await revokeDevicePush();
    }).catch(() => {});
    return () => window.removeEventListener("beforeinstallprompt", rememberInstall);
  }, [user, accountId]);
  return null;
}

export function PwaControls() {
  const t = useTranslations("Mobile");
  const { user, accountId } = useAuth();
  const [configured, setConfigured] = useState<string | null>(null);
  const [active, setActive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [supported, setSupported] = useState(false);
  const [standalone, setStandalone] = useState(false);
  const [status, setStatus] = useState("");
  const scope = user && accountId ? `${user.id}:${accountId}` : null;

  useEffect(() => {
    if (!scope) return;
    const controller = new AbortController();
    const detect = async () => {
      setStandalone(window.matchMedia("(display-mode: standalone)").matches || Boolean((navigator as Navigator & { standalone?: boolean }).standalone));
      const available = supportsPush();
      setSupported(available);
      if (!available) return;
      const device = await getDevicePush();
      if (controller.signal.aborted) return;
      setActive(Boolean(device && localStorage.getItem(PUSH_DEVICE_SCOPE) === scope));
      const res = await fetch("/api/push", { signal: controller.signal, cache: "no-store" });
      if (res.ok) setConfigured((await res.json()).publicKey);
    };
    void detect().catch(() => {});
    return () => controller.abort();
  }, [scope]);

  async function togglePush() {
    if ((!configured && !active) || !scope || busy) return;
    setBusy(true);
    setStatus("");
    try {
      if (active) {
        await revokeDevicePush();
        setActive(false);
        return;
      }
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setStatus(t("pushDenied"));
        return;
      }
      const registration = await navigator.serviceWorker.getRegistration("/");
      if (!registration?.active || !configured) throw new Error("Service worker unavailable");
      const key = configured.replace(/-/g, "+").replace(/_/g, "/");
      const appKey = Uint8Array.from(atob(key.padEnd(Math.ceil(key.length / 4) * 4, "=")), (char) => char.charCodeAt(0));
      const previous = await registration.pushManager.getSubscription();
      if (previous && localStorage.getItem(PUSH_DEVICE_SCOPE) !== scope) await previous.unsubscribe();
      const subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: appKey });
      const response = await fetch("/api/push", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(subscription),
      });
      if (!response.ok) {
        await subscription.unsubscribe();
        throw new Error("Push registration failed");
      }
      localStorage.setItem(PUSH_DEVICE_SCOPE, scope);
      setActive(true);
    } catch {
      setStatus(t("pushError"));
    } finally {
      setBusy(false);
    }
  }

  async function install() {
    if (!pendingInstall) {
      setStatus(t("installInstructions"));
      return;
    }
    const prompt = pendingInstall;
    pendingInstall = null;
    try {
      const { outcome } = await prompt.prompt();
      if (outcome === "accepted") setStatus(t("installRequested"));
    } catch {
      setStatus(t("installInstructions"));
    }
  }

  return (
    <div>
      {!standalone && (
        <button type="button" onClick={() => void install()} className="flex min-h-12 w-full items-center gap-3 border-b text-left text-sm">
          <Download className="text-muted-foreground size-5" />{t("install")}
          <ChevronRight className="text-muted-foreground ml-auto size-4" />
        </button>
      )}
      <button type="button" disabled={busy || !supported || (!active && !configured)} aria-pressed={active} onClick={() => void togglePush()} className="flex min-h-12 w-full items-center gap-3 border-b text-left text-sm disabled:text-muted-foreground">
        <Bell className="text-muted-foreground size-5" />{t("devicePush")}
        <span className="text-muted-foreground ml-auto text-xs">{busy ? t("saving") : active ? t("on") : supported && configured ? t("off") : t("pushUnavailable")}</span>
      </button>
      {status && <p role="status" className="text-muted-foreground py-2 text-sm">{status}</p>}
    </div>
  );
}
