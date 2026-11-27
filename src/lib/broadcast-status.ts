/**
 * Shared status badge config for broadcasts + recipients.
 *
 * Previously `statusConfig` was defined inline in both
 * /broadcasts/page.tsx and /broadcasts/[id]/page.tsx with slight
 * drift risk. One source of truth now.
 *
 * Badge shape: bg-*-500/10 + text-*-400 + border-*-500/20. The
 * translucent fills sit fine on both light and dark surfaces; neutral
 * statuses use text-muted-foreground so the label stays legible in
 * light mode (a solid slate-400 would be too faint on white).
 */

import type { BroadcastStatus, RecipientStatus } from "@/types";
import { TONE } from "@/lib/status-tones";

export interface StatusDisplay {
  label: string;
  classes: string;
  /**
   * Set true for statuses that should pulse in the UI to convey
   * "live / in-flight" — currently only `sending`.
   */
  pulse?: boolean;
}

export const broadcastStatusConfig: Record<BroadcastStatus, StatusDisplay> = {
  draft: {
    label: "draft",
    classes: TONE.neutral,
  },
  scheduled: {
    label: "scheduled",
    classes: TONE.info,
  },
  sending: {
    label: "sending",
    classes: TONE.warn,
    pulse: true,
  },
  sent: {
    label: "sent",
    classes: TONE.good,
  },
  failed: {
    label: "failed",
    classes: TONE.bad,
  },
};

export const recipientStatusConfig: Record<RecipientStatus, StatusDisplay> = {
  pending: {
    label: "pending",
    classes: TONE.neutral,
  },
  sent: {
    label: "sent",
    classes: TONE.info,
  },
  delivered: {
    label: "delivered",
    classes: TONE.good,
  },
  read: {
    label: "read",
    classes: TONE.good,
  },
  replied: {
    label: "replied",
    classes: TONE.violet,
  },
  failed: {
    label: "failed",
    classes: TONE.bad,
  },
};

/**
 * Tolerant lookup — callers often have a generic string status
 * coming from Supabase. Falls back to the "draft" / "pending"
 * entry so the UI never crashes on an unknown value.
 */
export function getBroadcastStatus(status: string): StatusDisplay {
  return (
    broadcastStatusConfig[status as BroadcastStatus] ??
    broadcastStatusConfig.draft
  );
}

export function getRecipientStatus(status: string): StatusDisplay {
  return (
    recipientStatusConfig[status as RecipientStatus] ??
    recipientStatusConfig.pending
  );
}

export const RECIPIENT_STATUSES: readonly RecipientStatus[] = [
  "pending",
  "sent",
  "delivered",
  "read",
  "replied",
  "failed",
];

const RECIPIENT_SUCCESS_LADDER: readonly RecipientStatus[] = [
  "pending",
  "sent",
  "delivered",
  "read",
  "replied",
];

const RECIPIENT_STATUSES_THAT_CAN_FAIL: readonly RecipientStatus[] = [
  "pending",
  "sent",
];

export function isRecipientStatus(value: string): value is RecipientStatus {
  return (RECIPIENT_STATUSES as readonly string[]).includes(value);
}

export function isValidRecipientTransition(
  current: RecipientStatus,
  incoming: RecipientStatus
): boolean {
  if (incoming === "failed") {
    return RECIPIENT_STATUSES_THAT_CAN_FAIL.includes(current);
  }
  if (current === "failed") return false;
  return (
    RECIPIENT_SUCCESS_LADDER.indexOf(incoming) >
    RECIPIENT_SUCCESS_LADDER.indexOf(current)
  );
}

export function allowedPredecessors(next: RecipientStatus): RecipientStatus[] {
  return RECIPIENT_STATUSES.filter((current) =>
    isValidRecipientTransition(current, next)
  );
}
