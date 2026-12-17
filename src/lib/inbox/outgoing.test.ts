import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { LIMIT_SECONDS } from '@/lib/whatsapp/meta-api-request';
import {
  findStored,
  postMessage,
  SETTLE_MS,
  type OutgoingMessage,
} from './outgoing';

const request = { conversation_id: 'A', content_text: 'hola' };
const answer = (status: number, body?: unknown) =>
  vi.fn(async () =>
    body === undefined
      ? new Response('<html>', { status })
      : Response.json(body, { status })
  );

beforeEach(() => vi.stubGlobal('navigator', { onLine: true }));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('what happened to a message (UX-001)', () => {
  it.each([
    ['the server refuses it', answer(400, { error: 'x' }), 'rejected'],
    ['there are too many', answer(429, { error: 'x' }), 'rejected'],
    ['Meta refuses it', answer(502, { error: 'Meta API error' }), 'rejected'],
    ['Meta does not confirm in time', answer(504, { error: 'x' }), 'unconfirmed'],
    ['the server fails, maybe after sending', answer(500, { error: 'x' }), 'unconfirmed'],
    ['a proxy answers for the server', answer(502), 'unconfirmed'],
  ])('%s', async (_name, fetch, failure) => {
    vi.stubGlobal('fetch', fetch);
    expect(await postMessage(request)).toMatchObject({ ok: false, failure });
  });

  it('a broken connection leaves the result unknown', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed')));
    expect(await postMessage(request)).toEqual({ ok: false, failure: 'no_answer' });
  });

  it('without a connection nothing is sent', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    vi.stubGlobal('navigator', { onLine: false });
    expect(await postMessage(request)).toEqual({ ok: false, failure: 'offline' });
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('looking for the stored copy before trying again', () => {
  const message = {
    id: 'temp-1',
    conversation_id: 'A',
    sender_type: 'agent',
    content_type: 'text',
    content_text: 'hola',
    status: 'failed',
    created_at: '2026-12-16T12:00:00Z',
    after: '2026-12-16T11:59:00Z',
    attemptedAt: 0,
  } as OutgoingMessage;
  function database(result: { data: unknown; error: unknown }) {
    const filters: unknown[][] = [];
    const query: Record<string, unknown> = {
      then: (done: (value: unknown) => unknown) =>
        Promise.resolve(result).then(done),
    };
    for (const name of ['select', 'eq', 'gt', 'order', 'limit'])
      query[name] = (...args: unknown[]) => {
        filters.push([name, ...args]);
        return query;
      };
    return { filters, client: { from: () => query } as unknown as SupabaseClient };
  }

  it('only counts the same text, in this chat, stored after it was sent', async () => {
    const { client, filters } = database({ data: [{ id: 'real' }], error: null });
    expect(await findStored(client, message)).toEqual({ id: 'real' });
    expect(filters).toEqual(
      expect.arrayContaining([
        ['eq', 'conversation_id', 'A'],
        ['eq', 'sender_type', 'agent'],
        ['eq', 'content_text', 'hola'],
        ['gt', 'created_at', '2026-12-16T11:59:00Z'],
      ])
    );
  });

  it('says so when it cannot check, instead of sending again', async () => {
    const { client } = database({ data: null, error: new Error('offline') });
    await expect(findStored(client, message)).rejects.toThrow('offline');
  });

  it('waits longer than the server waits for Meta', () => {
    expect(SETTLE_MS).toBeGreaterThan(LIMIT_SECONDS.send * 1000 + 2000);
  });

  it('gives the first request time to finish', async () => {
    vi.useFakeTimers();
    const { client, filters } = database({ data: [], error: null });
    const found = findStored(client, { ...message, attemptedAt: Date.now() });
    await vi.advanceTimersByTimeAsync(SETTLE_MS - 100);
    expect(filters).toEqual([]);
    await vi.advanceTimersByTimeAsync(100);
    expect(await found).toBeNull();
  });
});
