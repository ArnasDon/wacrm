import type { Notification } from "@/types";

export type UnreadCountChange = { kind: "delta"; delta: number } | { kind: "refetch" };

type NotificationRow = Omit<Partial<Notification>, "read_at"> & {
  read_at?: string | null;
};

type NotificationChange = {
  eventType: "INSERT" | "UPDATE" | "DELETE";
  new: NotificationRow;
  old: NotificationRow;
};

const NO_CHANGE: UnreadCountChange = { kind: "delta", delta: 0 };

export function notificationsAccountFilter(accountId: string): string {
  return `account_id=eq.${accountId}`;
}

export function unreadCountChange(
  change: NotificationChange,
  accountId: string,
): UnreadCountChange {
  if (change.eventType === "DELETE") return { kind: "refetch" };
  if (change.new.account_id !== accountId) return NO_CHANGE;
  if (change.eventType === "INSERT") {
    return change.new.read_at ? NO_CHANGE : { kind: "delta", delta: 1 };
  }
  const before = change.old.read_at;
  const after = change.new.read_at;
  if (before === undefined || after === undefined) return { kind: "refetch" };
  if (Boolean(before) === Boolean(after)) return NO_CHANGE;
  return { kind: "delta", delta: after ? -1 : 1 };
}
