import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { fetchOlderMessagePage } from './message-history';

describe('fetchOlderMessagePage', () => {
  it('advances beyond a page of messages with identical timestamps', async () => {
    const createdAt = '2026-11-30T12:00:00.123456+00:00';
    const [recent, oldest, next, last] = [4, 3, 2, 1].map((n) => ({
      id: `11111111-1111-4111-8111-11111111111${n}`,
      created_at: createdAt,
    }));
    let rows = [recent, oldest, next, last];
    const query = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      lte: vi.fn().mockReturnThis(),
      or: vi.fn(function (this: unknown, filter: string) {
        const boundary = `created_at.lt.${createdAt},and(created_at.eq.${createdAt},id.lt.${oldest.id})`;
        if (filter === boundary)
          rows = rows.filter((row) => row.id < oldest.id);
        return this;
      }),
      limit: vi.fn(async (limit: number) => ({ data: rows.slice(0, limit) })),
    };
    const db = {
      from: vi.fn().mockReturnValue(query),
    } as unknown as SupabaseClient;

    const page = await fetchOlderMessagePage(db, 'conversation-1', oldest, 2);

    expect(page.data).toEqual([next, last]);
    expect(query.eq).toHaveBeenCalledWith('conversation_id', 'conversation-1');
    expect(query.order.mock.calls).toEqual([
      ['created_at', { ascending: false }],
      ['id', { ascending: false }],
    ]);
  });
});
