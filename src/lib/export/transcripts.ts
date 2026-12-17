import type { SupabaseClient } from '@supabase/supabase-js';
import { pages } from './paginate';

interface Filters {
  conversation?: string | null;
  from?: string | null;
  to?: string | null;
  detached?: boolean;
}

export async function* transcriptLines(
  db: SupabaseClient,
  accountId: string,
  filters: Filters
) {
  const batches = pages<Record<string, unknown>>((start, end) => {
    let query = db
      .from('call_transcript_archive')
      .select(
        'call_session_id, contact_id, conversation_id, started_at, duration_seconds, received_at, state, transcript_text, original_json'
      )
      .eq('account_id', accountId);
    if (filters.detached) query = query.is('live_session_id', null);
    if (filters.conversation)
      query = query.eq('conversation_id', filters.conversation);
    if (filters.from)
      query = query.gte('started_at', filters.from + 'T00:00:00Z');
    if (filters.to)
      query = query.lt(
        'started_at',
        new Date(Date.parse(filters.to) + 86400000).toISOString()
      );
    return query.order('started_at').order('call_session_id').range(start, end);
  }, 8);
  for await (const batch of batches) {
    for (const { original_json, ...row } of batch) {
      const raw =
        typeof original_json === 'string'
          ? JSON.parse(original_json).transcript?.segments
          : null;
      const segments = Array.isArray(raw)
        ? raw
            .filter((s) => s && typeof s.text === 'string')
            .map(({ speaker, start, end, text }) => ({
              speaker,
              start,
              end,
              text,
            }))
        : [];
      const item = { ...row, segments };
      yield JSON.stringify(
        filters.detached ? { without_session: item } : item
      ) + '\n';
    }
  }
}
