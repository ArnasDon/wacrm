import type { SupabaseClient } from '@supabase/supabase-js';
import type { Conversation } from '@/types';
import { CONVERSATION_SELECT, normalizeConversations } from './conversations';
import type { InboxView } from './store';

/** Small first page, so the list paints early. */
export const FIRST_PAGE = 100;
/** What scrolling down or searching brings each time. */
export const VIEW_PAGE = 100;
/** Chats created without a message yet. */
const UNDATED = 50;

/**
 * The server lists the chats without messages after all the others. The ones
 * just created have to be in sight all the same.
 */
export async function undatedConversations(
  client: SupabaseClient,
  signal: AbortSignal
): Promise<Conversation[]> {
  const { data, error } = await client
    .from('conversations')
    .select(CONVERSATION_SELECT)
    .is('last_message_at', null)
    .order('created_at', { ascending: false })
    .limit(UNDATED)
    .abortSignal(signal);
  if (error) throw error;
  return normalizeConversations(data ?? []);
}

/** The last row received, in the order of the server. */
export interface Cursor {
  at: string | null;
  id: string;
}
export const cursorOf = (row: Conversation): Cursor => ({
  at: row.last_message_at ?? null,
  id: row.id,
});

/** The next chats of a filtered list, from the server (migration 084). */
export async function viewPage(
  client: SupabaseClient,
  view: InboxView,
  after: Cursor | null,
  signal: AbortSignal
): Promise<Conversation[]> {
  const { data, error } = await client
    .rpc('inbox_page', {
      p_status: view.filter,
      p_queue: view.queue,
      p_search: view.search.trim() || null,
      p_tag_ids: view.selectedTagIds.length ? view.selectedTagIds : null,
      p_company: view.selectedCompany,
      p_unreplied: view.unreplied,
      p_oldest_first: view.oldestFirst,
      p_cursor_at: after?.at ?? null,
      p_cursor_id: after?.id ?? null,
      p_limit: VIEW_PAGE,
    })
    .select(CONVERSATION_SELECT)
    .abortSignal(signal);
  if (error) throw error;
  return normalizeConversations((data ?? []) as never);
}
