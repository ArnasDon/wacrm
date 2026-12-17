import type { Message } from '@/types';

/** Apply a DB snapshot without losing edits/events received during its fetch. */
export function mergeMessageSnapshot(
  current: Message[],
  fetched: Message[],
  baseline: Message[]
): Message[] {
  const before = new Map(baseline.map((message) => [message.id, message]));
  const merged = new Map(fetched.map((message) => [message.id, message]));
  for (const message of current) {
    if (message.id.startsWith('temp-') || before.get(message.id) !== message) {
      merged.set(message.id, message);
    }
  }
  return sortMessages([...merged.values()]);
}

const compare = (a: Message, b: Message) =>
  Date.parse(a.created_at) - Date.parse(b.created_at) ||
  a.id.localeCompare(b.id);

/**
 * What a partial read does not cover: the stored messages before its oldest
 * one. They stay as they are instead of passing for deleted.
 */
export function messagesBefore(
  current: Message[],
  fetched: Message[]
): Message[] {
  if (!fetched.length) return [];
  const oldest = fetched.reduce((a, b) => (compare(b, a) < 0 ? b : a));
  return current.filter(
    (message) =>
      !message.id.startsWith('temp-') && compare(message, oldest) < 0
  );
}

/** Whether it goes before every stored message of the list. */
export function precedes(message: Message, messages: Message[]): boolean {
  const oldest = messages.find((row) => !row.id.startsWith('temp-'));
  return !!oldest && compare(message, oldest) < 0;
}

export function sortMessages(messages: Message[]): Message[] {
  return messages.slice().sort(compare);
}

/** Replace only the acknowledged optimistic row, never unrelated pending sends. */
export function updateMessage(
  messages: Message[],
  id: string,
  updates: Partial<Message>
): Message[] {
  if (
    updates.id &&
    updates.id !== id &&
    messages.some((m) => m.id === updates.id)
  ) {
    return messages.filter((m) => m.id !== id);
  }
  return sortMessages(
    messages.map((m) => (m.id === id ? { ...m, ...updates } : m))
  );
}
