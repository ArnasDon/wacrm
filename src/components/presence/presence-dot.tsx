"use client";

import { formatDistance } from "date-fns";
import { useLocale, useTranslations } from "next-intl";
import { dateFnsLocale } from "@/lib/i18n/date-locale";
import { cn } from "@/lib/utils";
import type { PresenceStatus } from "@/lib/presence";

/** Single source of truth for presence colours. */
export const PRESENCE_DOT_CLASS: Record<PresenceStatus, string> = {
  online: "bg-success",
  away: "bg-warning",
  offline: "bg-muted-foreground",
};

/** "En línea", "Ausente" or when the person was last seen. */
export function usePresenceLabel() {
  const t = useTranslations("Inbox.presence");
  const locale = dateFnsLocale(useLocale());
  return (status: PresenceStatus, lastSeenAt: string | null | undefined, now: number) => {
    const last = lastSeenAt ? new Date(lastSeenAt) : null;
    if (status !== "offline" || !last || Number.isNaN(last.getTime())) return t(status);
    return t("lastSeen", { time: formatDistance(last, now, { addSuffix: true, locale }) });
  };
}

/**
 * A small presence dot. Used inline (e.g. the inbox Assign dropdown)
 * and, with `asAvatarBadge`-style positioning supplied via className,
 * layered onto an avatar. `label` powers the native title/aria for
 * the lightweight inline case; the roster wraps it in a real Tooltip.
 */
export function PresenceDot({
  status,
  label,
  className,
}: {
  status: PresenceStatus;
  label?: string;
  className?: string;
}) {
  return (
    <span
      role={label ? "img" : undefined}
      aria-label={label}
      title={label}
      className={cn(
        "inline-block size-2 shrink-0 rounded-full",
        PRESENCE_DOT_CLASS[status],
        className,
      )}
    />
  );
}
