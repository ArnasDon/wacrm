import { expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { conversationPages } from './load-conversations';

type Row = { id: string; last_message_at: string | null };

/** Enough of PostgREST to run the keyset query against rows in memory. */
function database(rows: Row[]) {
  const newestFirst = [...rows].sort(
    (a, b) =>
      (b.last_message_at ?? '').localeCompare(a.last_message_at ?? '') ||
      b.id.localeCompare(a.id)
  );
  const query = () => {
    let found = newestFirst;
    const api = {
      select: () => api,
      order: () => api,
      or: (filter: string) => {
        const [, at, , id] = filter.match(
          /^last_message_at\.lt\.(.+?),and\(last_message_at\.eq\.(.+?),id\.lt\.(.+?)\),last_message_at\.is\.null$/
        )!;
        found = found.filter(
          (row) =>
            row.last_message_at === null ||
            row.last_message_at < at ||
            (row.last_message_at === at && row.id < id)
        );
        return api;
      },
      is: () => {
        found = found.filter((row) => row.last_message_at === null);
        return api;
      },
      lt: (_column: string, id: string) => {
        found = found.filter((row) => row.id < id);
        return api;
      },
      limit: (size: number) => {
        found = found.slice(0, size);
        return api;
      },
      abortSignal: async () => ({ data: found, error: null }),
    };
    return api;
  };
  return { from: query } as unknown as SupabaseClient;
}

it('walks past 1,000 conversations without gaps or repeats, including undated ones', async () => {
  const rows = Array.from({ length: 1730 }, (_, i) => ({
    id: String(i).padStart(5, '0'),
    // Groups of seven share a timestamp; the last third has none.
    last_message_at:
      i < 1150
        ? new Date(Date.UTC(2026, 0, 1, 0, Math.floor(i / 7))).toISOString()
        : null,
  }));
  const seen: string[] = [];
  for await (const page of conversationPages(
    database(rows),
    new AbortController().signal
  ))
    seen.push(...page.map((row) => row.id));
  expect(seen).toHaveLength(1730);
  expect(new Set(seen).size).toBe(1730);
});
