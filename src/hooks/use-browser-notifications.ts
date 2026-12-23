"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { subscribeRealtimeTables } from "@/lib/realtime/client";
import type { Message } from "@/types";
import {
  DEFAULT_NOTIFICATION_LABELS,
  buildNotificationContent,
  conversationHref,
  getNotificationPermission,
  pickContactDisplayName,
  readBrowserNotifyPref,
  shouldNotifyForMessage,
  subscribeBrowserNotifyPref,
  viewedConversationFromLocation,
  type NotificationLabels,
} from "@/lib/notifications/browser-notify";

const serverSnapshot = () => false;

/**
 * The device-scoped "browser notifications" opt-in, kept in sync with
 * localStorage across this tab (settings toggle) and other tabs.
 */
export function useBrowserNotifyPref(): boolean {
  return useSyncExternalStore(
    subscribeBrowserNotifyPref,
    readBrowserNotifyPref,
    serverSnapshot,
  );
}

/**
 * Desktop notifications for new inbound customer messages over the shared
 * account-scoped SSE stream. Only live events are considered — no backlog
 * burst on page load.
 */
export function useBrowserNotifications(): void {
  const enabled = useBrowserNotifyPref();
  const router = useRouter();
  const t = useTranslations("Settings.browserNotifications.labels");

  const labelsRef = useRef<NotificationLabels>(DEFAULT_NOTIFICATION_LABELS);
  useEffect(() => {
    labelsRef.current = {
      fallbackTitle: t("fallbackTitle"),
      image: t("image"),
      audio: t("audio"),
      video: t("video"),
      document: t("document"),
      location: t("location"),
      template: t("template"),
    };
  });

  const seenRef = useRef<Map<string, number>>(new Map());

  useEffect(() => {
    if (!enabled) return;
    if (getNotificationPermission() === "unsupported") return;

    let cancelled = false;

    const notify = async (msg: Message) => {
      let contact:
        | { name?: string | null; wa_username?: string | null; phone?: string | null }
        | null = null;
      try {
        const convRes = await fetch(
          `/api/conversations/${encodeURIComponent(msg.conversation_id)}`,
        );
        if (convRes.ok) {
          const convBody = (await convRes.json()) as {
            conversation?: { contact_id?: string | null };
          };
          const contactId = convBody.conversation?.contact_id;
          if (contactId) {
            const contactRes = await fetch(
              `/api/contacts/${encodeURIComponent(contactId)}`,
            );
            if (contactRes.ok) {
              const contactBody = (await contactRes.json()) as {
                contact?: {
                  name?: string | null;
                  wa_username?: string | null;
                  phone?: string | null;
                };
              };
              contact = contactBody.contact ?? null;
            }
          }
        }
      } catch {
        // Fallback title is fine if contact lookup fails.
      }
      if (cancelled) return;

      const { title, body } = buildNotificationContent(
        msg,
        pickContactDisplayName(contact),
        labelsRef.current,
      );

      try {
        const notification = new Notification(title, {
          body,
          tag: msg.conversation_id,
          icon: "/icon",
        });
        notification.onclick = () => {
          window.focus();
          router.push(conversationHref(msg.conversation_id));
          notification.close();
        };
      } catch (err) {
        console.error("[useBrowserNotifications] failed to show:", err);
      }
    };

    const unsub = subscribeRealtimeTables(["messages"], (payload) => {
      if (payload.eventType !== "INSERT") return;
      if (getNotificationPermission() !== "granted") return;
      const msg = payload.new as unknown as Message;
      const shouldNotify = shouldNotifyForMessage(msg, {
        documentVisible: document.visibilityState === "visible",
        viewingConversationId: viewedConversationFromLocation(
          window.location.pathname,
          window.location.search,
        ),
        seen: seenRef.current,
      });
      if (!shouldNotify) return;
      void notify(msg);
    });

    return () => {
      cancelled = true;
      unsub();
    };
  }, [enabled, router]);
}
