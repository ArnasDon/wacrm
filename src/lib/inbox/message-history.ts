import type { SupabaseClient } from '@supabase/supabase-js';
import type { Message } from '@/types';
import { keysetFilter } from '@/lib/api/v1/pagination';

export function fetchOlderMessagePage(
  db: SupabaseClient,
  conversationId: string,
  oldest: Pick<Message, 'id' | 'created_at'>,
  limit: number
) {
  return db
    .from('messages')
    .select('*')
    .eq('conversation_id', conversationId)
    .or(keysetFilter({ createdAt: oldest.created_at, id: oldest.id })!)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(limit);
}
