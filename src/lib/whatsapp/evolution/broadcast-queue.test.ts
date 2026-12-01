import { beforeEach, describe, expect, it, vi } from 'vitest';

const claim = vi.fn();
const release = vi.fn();
const plan = vi.fn();
const finalize = vi.fn();
const send = vi.fn();

vi.mock('@/lib/whatsapp/broadcast-resume', () => ({
  claimBroadcastDelivery: (...a: unknown[]) => claim(...a),
  releaseBroadcastDelivery: (...a: unknown[]) => release(...a),
  planBroadcastResume: (...a: unknown[]) => plan(...a),
}));
vi.mock('@/lib/whatsapp/broadcast-core', () => ({
  BroadcastError: class extends Error {
    code: string;
    constructor(code: string) {
      super(code);
      this.code = code;
    }
  },
  finalizeBroadcastStatus: (...a: unknown[]) => finalize(...a),
}));
vi.mock('@/lib/whatsapp/meta-api', () => ({
  sendTemplateMessage: (...a: unknown[]) => send(...a),
}));

import { queueEvolutionBroadcast, runEvolutionBroadcastQueue } from './broadcast-queue';

type Update = { table: string; row: Record<string, unknown> };

function fakeDb(opts: { due: unknown[]; sentToday?: number; config?: Record<string, unknown> }) {
  const updates: Update[] = [];
  const db = {
    from(table: string) {
      let update: Record<string, unknown> | null = null;
      let head = false;
      const b: Record<string, unknown> = {};
      const chain = () => b;
      for (const op of ['eq', 'or', 'order', 'limit', 'gte', 'in']) b[op] = vi.fn(chain);
      b.select = vi.fn((_c: string, o?: { head?: boolean }) => {
        head = !!o?.head;
        return b;
      });
      b.update = vi.fn((row: Record<string, unknown>) => {
        update = row;
        updates.push({ table, row });
        return b;
      });
      b.maybeSingle = vi.fn(async () => ({ data: opts.config ?? null, error: null }));
      b.then = (resolve: (v: unknown) => void) => {
        if (update) return resolve({ data: null, error: null });
        if (head) return resolve({ count: opts.sentToday ?? 0, error: null });
        return resolve({ data: table === 'broadcasts' ? opts.due : [], error: null });
      };
      return b;
    },
  };
  return { db: db as never, updates };
}

function planWith(n: number) {
  return {
    plan: {
      broadcastId: 'b1',
      templateName: 'promo',
      templateLanguage: 'pt_BR',
      phoneNumberId: 'evo:wacrm-1',
      accessToken: 'k',
      templateRow: { id: 't', name: 'promo', body_text: 'Oi', header_media_url: 'https://a/1.jpg' },
      planned: Array.from({ length: n }, (_, i) => ({
        recipientRowId: `r${i}`,
        phone: `+55119999900${String(i).padStart(2, '0')}`,
        params: [],
      })),
      rejected: 0,
    },
    remaining: 0,
    unsendable: 0,
  };
}

function clock(start = 1_000_000) {
  let t = start;
  return {
    now: () => t,
    sleep: vi.fn(async (ms: number) => {
      t += ms;
    }),
    random: () => 0.5,
  };
}

beforeEach(() => {
  for (const f of [claim, release, plan, finalize, send]) f.mockReset();
  claim.mockResolvedValue(true);
  send.mockResolvedValue({ messageId: 'm' });
});

const due = [{ id: 'b1', account_id: 'a1', aglabs_header_media_url: null }];

describe('runEvolutionBroadcastQueue', () => {
  it('sends one message at a time with a random pause, within the budget', async () => {
    plan.mockResolvedValue(planWith(10));
    const { db, updates } = fakeDb({ due });
    const deps = clock();

    // 14s per pause (8–20s, random 0.5) → 4 messages fit in 50s.
    const r = await runEvolutionBroadcastQueue(db, 50_000, deps);

    expect(r).toMatchObject({ broadcasts: 1, sent: 4, failed: 0 });
    expect(send).toHaveBeenCalledTimes(4);
    expect(deps.sleep).toHaveBeenCalledWith(14_000);
    expect(updates.some((u) => u.table === 'broadcasts' && 'aglabs_next_send_at' in u.row)).toBe(true);
    expect(release).toHaveBeenCalledWith(db, 'b1');
  });

  it('stops at the daily limit and retries later', async () => {
    plan.mockResolvedValue(planWith(10));
    const { db } = fakeDb({ due, sentToday: 199, config: { aglabs_broadcast_daily_limit: 200 } });

    const r = await runEvolutionBroadcastQueue(db, 50_000, clock());

    expect(r).toMatchObject({ sent: 1, limited: 1 });
  });

  it('skips a broadcast another tick is already sending', async () => {
    claim.mockResolvedValue(false);
    const { db } = fakeDb({ due });

    const r = await runEvolutionBroadcastQueue(db, 50_000, clock());

    expect(r.sent).toBe(0);
    expect(plan).not.toHaveBeenCalled();
    expect(release).not.toHaveBeenCalled();
  });

  it('uses the media chosen in the wizard', async () => {
    plan.mockResolvedValue(planWith(1));
    const { db } = fakeDb({ due: [{ ...due[0], aglabs_header_media_url: 'https://b/2.jpg' }] });

    await runEvolutionBroadcastQueue(db, 50_000, clock());

    expect(send.mock.calls[0][0].template.header_media_url).toBe('https://b/2.jpg');
  });

  it('marks a recipient failed when the send fails and keeps going', async () => {
    plan.mockResolvedValue(planWith(2));
    send.mockRejectedValueOnce(new Error('boom'));
    const { db, updates } = fakeDb({ due });

    const r = await runEvolutionBroadcastQueue(db, 50_000, clock());

    expect(r).toMatchObject({ sent: 1, failed: 1 });
    expect(updates.find((u) => u.row.status === 'failed')?.row.error_message).toBe('boom');
    expect(finalize).toHaveBeenCalled();
  });
});

describe('queueEvolutionBroadcast', () => {
  it('hands the broadcast to the queue and resets failed recipients', async () => {
    const { db, updates } = fakeDb({ due: [] });
    await queueEvolutionBroadcast(db, { broadcastId: 'b1', planned: planWith(2).plan.planned });
    expect(updates[0].row).toMatchObject({ status: 'pending' });
    expect(updates.at(-1)!.row).toMatchObject({ status: 'sending', aglabs_queued: true });
  });
});
