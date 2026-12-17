import type { Conversation } from '@/types';
import { matchesContactFilters } from './conversations';
import type { InboxQueue, InboxView } from './store';

/** Who is looking: some queues depend on it. */
export interface Viewer {
  userId?: string;
  hasAi: boolean;
}

export function inQueue(
  row: Conversation,
  queue: InboxQueue,
  { userId, hasAi }: Viewer
): boolean {
  switch (queue) {
    case 'all':
      return true;
    case 'mine':
      return row.assigned_agent_id === userId;
    case 'unassigned':
      return !row.assigned_agent_id;
    case 'ai':
      return (
        hasAi &&
        !row.assigned_agent_id &&
        !row.ai_autoreply_disabled &&
        row.status === 'open'
      );
    case 'team':
      return Boolean(row.assigned_agent_id && row.assigned_agent_id !== userId);
  }
}

/**
 * Whether a chat belongs in the list as it is filtered. `inbox_page`
 * (migration 084) asks the server the same: one that only one of the two lets
 * through would be loaded and never shown.
 */
export function matchesView(
  row: Conversation,
  view: InboxView,
  viewer: Viewer
): boolean {
  if (view.filter === 'unread') {
    if (!(row.unread_count > 0)) return false;
  } else if (view.filter === 'snoozed') {
    if (row.status !== 'pending' || !row.snoozed_until) return false;
  } else if (view.filter !== 'all' && row.status !== view.filter) return false;

  if (
    !matchesContactFilters(row, {
      tagIds: view.selectedTagIds,
      company: view.selectedCompany,
    })
  )
    return false;

  const text = view.search.trim().toLowerCase();
  if (
    text &&
    ![row.contact?.name, row.contact?.phone, row.last_message_text].some(
      (value) => value?.toLowerCase().includes(text)
    )
  )
    return false;

  return (
    inQueue(row, view.queue, viewer) &&
    (!view.unreplied || row.last_inbox_sender === 'customer')
  );
}

/** Same key, same rows from the server in the same order. */
export const viewKey = (view: InboxView): string =>
  JSON.stringify([
    view.filter,
    view.queue,
    view.search.trim().toLowerCase(),
    [...view.selectedTagIds].sort(),
    view.selectedCompany,
    view.unreplied,
    view.oldestFirst,
  ]);

/** Every chat, newest first. */
export const EVERYTHING = viewKey({
  filter: 'all',
  queue: 'all',
  search: '',
  selectedTagIds: [],
  selectedCompany: null,
  unreplied: false,
  oldestFirst: false,
});
