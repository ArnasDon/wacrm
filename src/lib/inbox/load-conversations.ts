import type { SupabaseClient } from '@supabase/supabase-js';
import type { Conversation } from '@/types';
import { CONVERSATION_SELECT, normalizeConversations } from './conversations';

/** Small first page, so the list paints early; PostgREST caps any page at 1000. */
const FIRST_PAGE = 100;
const PAGE = 500;

/**
 * Every conversation the caller may read, newest first, page by page.
 *
 * Keyset instead of offset: a chat that gets a message mid-load moves to the
 * top, and an offset would then skip one row at each page boundary.
 */
export async function* conversationPages(
  client: SupabaseClient,
  signal: AbortSignal
): AsyncGenerator<Conversation[]> {
  let last: Conversation | undefined;
  for (;;) {
    const size = last ? PAGE : FIRST_PAGE;
    let query = client.from('conversations').select(CONVERSATION_SELECT);
    if (last)
      query = last.last_message_at
        ? query.or(
            `last_message_at.lt.${last.last_message_at},and(last_message_at.eq.${last.last_message_at},id.lt.${last.id}),last_message_at.is.null`
          )
        : query.is('last_message_at', null).lt('id', last.id);
    const { data, error } = await query
      .order('last_message_at', { ascending: false, nullsFirst: false })
      .order('id', { ascending: false })
      .limit(size)
      .abortSignal(signal);
    if (error) throw error;
    const rows = normalizeConversations(data ?? []);
    yield rows;
    if (rows.length < size) return;
    last = rows[rows.length - 1];
  }
}

/**
 * Conversations written since `since`. Null when there are too many to fetch
 * this way and the caller should load everything instead.
 */
export async function changedConversations(
  client: SupabaseClient,
  since: string,
  signal: AbortSignal
): Promise<Conversation[] | null> {
  const { data, error } = await client
    .from('conversations')
    .select(CONVERSATION_SELECT)
    .gte('updated_at', since)
    .order('id')
    .limit(PAGE)
    .abortSignal(signal);
  if (error) throw error;
  return data && data.length < PAGE ? normalizeConversations(data) : null;
}
