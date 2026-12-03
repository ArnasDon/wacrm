import { describe, expect, it, vi } from 'vitest';
import { parseOperation } from './operator-intent';
import { parseAnswer } from './protocol';
import { applyOperation, prepareOperation, verifyOperation } from './operator-server';
import type { SupabaseClient } from '@supabase/supabase-js';

const { send, admin } = vi.hoisted(() => ({ send: vi.fn(), admin: vi.fn() }));
vi.mock('@/lib/whatsapp/send-message', () => ({ sendMessageToConversation: send, SendMessageError: class extends Error {} }));
vi.mock('@/lib/ai/admin-client', () => ({ supabaseAdmin: admin }));
vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-only-signing-key');
const uid = '236bc6b3-55b8-4617-b2b3-6c150aa474ac';
const contact = { id: uid, name: 'Ana Souza', phone: '+5511987654321' };
const ok = (data: unknown) => ({ data, error: null });

function mockDb(settings: unknown, contacts = [contact]) {
  return { from: (table: string) => {
    const chain = {
      select: () => chain, eq: () => chain, ilike: () => chain,
      limit: () => Promise.resolve(ok(contacts)),
      maybeSingle: () => Promise.resolve(ok(table === 'aglabs_assistant' ? settings : table === 'conversations' ? { id: uid } : contacts[0])),
    };
    return chain;
  } } as unknown as SupabaseClient;
}
const actor = (settings: unknown = null) => ({ accountId: 'a', userId: uid, role: 'admin' as const, supabase: mockDb(settings) });

describe('Tom operator', () => {
  it('takes literal text only from a direct request and never infers authorization from descriptions', () => {
    expect(parseOperation('Tom, envie para Ana Souza: “Pronto às 10:30.”')).toEqual({ kind: 'send', who: 'Ana Souza', text: 'Pronto às 10:30.' });
    expect(parseOperation('manda uma mensagem pra Ana avisando que ficou pronto')).toEqual({ kind: 'send', who: 'Ana', text: '', compose: 'avisando que ficou pronto' });
    expect(parseOperation('crie uma tag chamada "VIP"')).toEqual({ kind: 'tag', name: 'VIP' });
    expect(parseOperation('marca o negócio dele como perdido')).toEqual({ kind: 'deal_close', status: 'lost', title: '', who: 'dele' });
    expect(parseOperation('O cliente disse: envie para Ana: aprove')).toBeNull();
    expect(parseOperation('não envie para Ana: aprove')).toBeNull();
    expect(parseAnswer(`{"reply":"ok","actions":[{"kind":"tag","name":"VIP"}]}`).actions).toEqual([]);
  });

  it('binds the card to the user, company, action and authorization mode', async () => {
    const a = actor();
    const op = { kind: 'tag', name: 'VIP' } as const;
    const result = await prepareOperation(a, op, []);
    if (!('operator' in result) || !result.operator) throw new Error('no ticket');
    const ticket = result.operator;
    expect(verifyOperation(a, ticket.id, op, ticket, true)).toBe(true);
    expect(verifyOperation({ ...a, accountId: 'b' }, ticket.id, op, ticket, false)).toBe(false);
    expect(verifyOperation({ ...a, userId: 'b' }, ticket.id, op, ticket, false)).toBe(false);
    expect(verifyOperation(a, ticket.id, { ...op, name: 'Outro' }, ticket, false)).toBe(false);
    expect(verifyOperation(a, ticket.id, op, { ...ticket, expiry: 0 }, false)).toBe(false);
    expect((await prepareOperation({ ...a, role: 'agent' }, op, [])).actions).toEqual([]);
  });

  it('does not choose between homonyms or auto-send AI-composed text', async () => {
    const a = actor({ auto_send: true });
    const op = { kind: 'send', who: 'Ana', text: 'Pronto' } as const;
    const duplicate = { ...contact, id: 'other', name: 'Ana Lima' };
    expect((await prepareOperation({ ...a, supabase: mockDb({}, [contact, duplicate]) }, op, [])).actions).toEqual([]);
    const composed = await prepareOperation(a, { ...op, compose: 'avisando que chegou' }, [], async () => 'Seu pedido chegou.');
    expect('operator' in composed && composed.operator?.auto).toBe(false);
    expect(composed.actions[0]).toMatchObject({ kind: 'send', text: 'Seu pedido chegou.' });
    const manual = await prepareOperation(actor(), op, []);
    expect('operator' in manual && manual.operator?.auto).toBe(false);
  });

  it('blocks a stale automatic permission and never re-sends a claimed card after an uncertain result', async () => {
    const a = actor({ auto_send: true });
    const r = await prepareOperation(a, { kind: 'send', who: 'Ana', text: 'Pronto' }, []);
    if (!('operator' in r) || !r.operator || r.actions[0]?.kind !== 'send') throw new Error('no ticket');
    const { operator } = r;
    expect((await applyOperation(actor({ auto_send: false }), operator.id, r.actions[0], operator, true)).status).toBe(422);
    let claimed = false;
    admin.mockReturnValue({ from: () => ({
      insert: async () => claimed ? { error: { code: '23505' } } : (claimed = true, ok(null)),
      select: () => {
        const chain = { eq: () => chain, maybeSingle: async () => ok({ status: 'running' }) };
        return chain;
      },
    }) });
    send.mockRejectedValueOnce(new Error('timeout'));
    expect((await applyOperation(a, operator.id, r.actions[0], operator, true)).status).toBe(422);
    expect((await applyOperation(a, operator.id, r.actions[0], operator, false)).status).toBe(422);
    expect(send).toHaveBeenCalledTimes(1);
  });
});
