import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  publishRealtimeEvent,
  resetRealtimeTransportForTests,
  subscribeForAccount,
  type RealtimeMessage,
} from './bus';

const h = vi.hoisted(() => ({
  caller: { accountId: 'acc-1', userId: 'user-1' } as {
    accountId: string;
    userId: string;
  } | null,
}));

vi.mock('@/lib/auth/account', () => ({
  getCurrentAccount: vi.fn(async () => {
    if (!h.caller) throw Object.assign(new Error('Unauthorized'), { status: 401 });
    return h.caller;
  }),
  toErrorResponse: vi.fn((err: { status?: number }) =>
    Response.json({ error: 'auth' }, { status: err.status ?? 500 }),
  ),
}));

import { GET } from '@/app/api/realtime/stream/route';

beforeEach(() => {
  resetRealtimeTransportForTests();
  h.caller = { accountId: 'acc-1', userId: 'user-1' };
});

describe('realtime bus', () => {
  it('delivers inbound message + media events live to the same account only', () => {
    const acc1: RealtimeMessage[] = [];
    const acc2: RealtimeMessage[] = [];

    const unsub1 = subscribeForAccount({ accountId: 'acc-1', userId: 'user-1' }, (e) =>
      acc1.push(e),
    );
    const unsub2 = subscribeForAccount({ accountId: 'acc-2', userId: 'user-2' }, (e) =>
      acc2.push(e),
    );

    publishRealtimeEvent({
      accountId: 'acc-1',
      table: 'messages',
      eventType: 'INSERT',
      new: {
        id: 'msg-1',
        content_type: 'image',
        media_url: '/api/media/chat-media/account-acc-1/inbound/1-img.jpg',
      },
    });

    unsub1();
    unsub2();

    expect(acc1).toHaveLength(1);
    expect(acc1[0].new.media_url).toBe(
      '/api/media/chat-media/account-acc-1/inbound/1-img.jpg',
    );
    expect(acc2).toHaveLength(0);
  });

  it('scopes notifications strictly to the target userId within the same account', () => {
    const target: RealtimeMessage[] = [];
    const teammate: RealtimeMessage[] = [];
    const otherAccount: RealtimeMessage[] = [];

    const u1 = subscribeForAccount({ accountId: 'acc-1', userId: 'user-1' }, (e) =>
      target.push(e),
    );
    const u2 = subscribeForAccount({ accountId: 'acc-1', userId: 'user-2' }, (e) =>
      teammate.push(e),
    );
    const u3 = subscribeForAccount({ accountId: 'acc-2', userId: 'user-1' }, (e) =>
      otherAccount.push(e),
    );

    publishRealtimeEvent({
      accountId: 'acc-1',
      userId: 'user-1',
      table: 'notifications',
      eventType: 'INSERT',
      new: { id: 'notif-1', title: 'Conversation assigned to you' },
    });

    u1();
    u2();
    u3();

    expect(target).toHaveLength(1);
    expect(teammate).toHaveLength(0);
    expect(otherAccount).toHaveLength(0);
  });
});

describe('GET /api/realtime/stream', () => {
  it('returns 401 when unauthenticated', async () => {
    h.caller = null;
    const res = await GET(new Request('http://localhost/api/realtime/stream'));
    expect(res.status).toBe(401);
  });

  it('streams ready and account-scoped change frames while blocking foreign accounts', async () => {
    const controller = new AbortController();
    const res = await GET(
      new Request('http://localhost/api/realtime/stream', { signal: controller.signal }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');

    const reader = res.body!.getReader();
    const decoder = new TextDecoder();

    const first = await reader.read();
    expect(decoder.decode(first.value)).toContain('retry: 3000');

    // Foreign event must never appear in stream.
    publishRealtimeEvent({
      accountId: 'acc-OTHER',
      table: 'messages',
      eventType: 'INSERT',
      new: { id: 'secret-msg' },
    });
    // Own account event must arrive immediately.
    publishRealtimeEvent({
      accountId: 'acc-1',
      table: 'messages',
      eventType: 'INSERT',
      new: {
        id: 'own-msg',
        media_url: '/api/media/chat-media/account-acc-1/inbound/1-photo.jpg',
      },
    });

    let collected = '';
    for (let i = 0; i < 4; i++) {
      const chunk = await reader.read();
      if (chunk.done) break;
      collected += decoder.decode(chunk.value);
      if (collected.includes('own-msg')) break;
    }

    controller.abort();
    expect(collected).toContain('own-msg');
    expect(collected).not.toContain('secret-msg');
  });
});
