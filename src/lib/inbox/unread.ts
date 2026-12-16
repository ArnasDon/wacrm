import type { Conversation } from '@/types';

export type UnreadState = Pick<
  Conversation,
  | 'id'
  | 'unread_count'
  | 'unread_revision'
  | 'last_message_at'
  | 'last_message_text'
>;
/** A late fetch/RPC/event must never restore an older unread aggregate. */
export function mergeUnreadState<T extends UnreadState>(
  current: T | undefined,
  incoming: T
): T {
  if (
    current?.last_message_at &&
    incoming.last_message_at &&
    current.last_message_at > incoming.last_message_at
  ) {
    incoming = {
      ...incoming,
      last_message_at: current.last_message_at,
      last_message_text: current.last_message_text,
    };
  }
  return current &&
    (current.unread_revision ?? 0) > (incoming.unread_revision ?? 0)
    ? {
        ...incoming,
        unread_count: current.unread_count,
        unread_revision: current.unread_revision,
      }
    : incoming;
}

/** Same stored row, so the copy on screen can keep its identity. */
function unchanged(a: Conversation, b: Conversation) {
  const tags = (row: Conversation) =>
    (row.contact?.tags ?? [])
      .map((tag) => `${tag.id}:${tag.name}:${tag.color}`)
      .sort()
      .join();
  return (
    !!a.updated_at &&
    a.updated_at === b.updated_at &&
    a.unread_count === b.unread_count &&
    a.unread_revision === b.unread_revision &&
    a.contact?.updated_at === b.contact?.updated_at &&
    !a.contact === !b.contact &&
    tags(a) === tags(b)
  );
}

/** Add or update the fetched rows. Rows that were not fetched stay as they are. */
export function mergeConversationRows(
  current: Conversation[],
  fetched: Conversation[],
  baseline: Conversation[]
): Conversation[] {
  const before = new Map(baseline.map((row) => [row.id, row]));
  const result = new Map(current.map((row) => [row.id, row]));
  for (const row of fetched) {
    const latest = result.get(row.id);
    if (!latest && before.has(row.id)) continue; // deleted during fetch
    if (latest && unchanged(latest, row)) continue;
    const aggregate = mergeUnreadState(latest, row);
    result.set(
      row.id,
      latest && before.get(row.id) !== latest
        ? {
            ...row,
            ...latest,
            contact: row.contact ?? latest.contact,
            unread_count: aggregate.unread_count,
            unread_revision: aggregate.unread_revision,
          }
        : aggregate
    );
  }
  return [...result.values()];
}

/** Like mergeConversationRows, for a complete fetch: what is missing was deleted. */
export function mergeConversationSnapshot(
  current: Conversation[],
  fetched: Conversation[],
  baseline: Conversation[]
): Conversation[] {
  const before = new Map(baseline.map((row) => [row.id, row]));
  const found = new Set(fetched.map((row) => row.id));
  // A row that changed while the pages were loading may have moved past them.
  return mergeConversationRows(current, fetched, baseline).filter(
    (row) => found.has(row.id) || before.get(row.id) !== row
  );
}

/** Newest first. Returns the same array when it is already in order. */
export function sortConversations(rows: Conversation[]): Conversation[] {
  const keyed = rows.map((row) => ({
    row,
    at: Date.parse(row.last_message_at ?? row.created_at) || 0,
  }));
  const order = (a: (typeof keyed)[number], b: (typeof keyed)[number]) =>
    b.at - a.at || (a.row.id < b.row.id ? 1 : a.row.id > b.row.id ? -1 : 0);
  if (keyed.every((item, i) => i === 0 || order(keyed[i - 1], item) <= 0))
    return rows;
  return keyed.sort(order).map(({ row }) => row);
}
