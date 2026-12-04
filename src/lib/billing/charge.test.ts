import { beforeEach, describe, expect, it, vi } from 'vitest';

const sendTemplateMessage = vi.fn();
vi.mock('@/lib/whatsapp/meta-api', () => ({
  sendTemplateMessage: (...args: unknown[]) => sendTemplateMessage(...args),
}));

import {
  InsufficientBalanceError,
  sendBilledTemplateMessage,
  templateCategory,
} from './charge';

type RpcResult = { data: unknown; error: unknown } | Error;

function makeDb(charge: RpcResult, refund: RpcResult = { data: true, error: null }) {
  const calls: { fn: string; args: Record<string, unknown> }[] = [];
  const db = {
    rpc: vi.fn(async (fn: string, args: Record<string, unknown>) => {
      calls.push({ fn, args });
      const r = fn === 'billing_refund' ? refund : charge;
      if (r instanceof Error) throw r;
      return r;
    }),
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { db: db as any, calls };
}

const ARGS = {
  phoneNumberId: 'pn',
  accessToken: 'tok',
  to: '15550001111',
  templateName: 'promo_july',
  template: { category: 'Utility' },
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
} as any;

beforeEach(() => {
  sendTemplateMessage.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('templateCategory', () => {
  it('maps Meta categories and defaults to marketing', () => {
    expect(templateCategory('Utility')).toBe('utility');
    expect(templateCategory('AUTHENTICATION')).toBe('authentication');
    expect(templateCategory('Marketing')).toBe('marketing');
    expect(templateCategory(undefined)).toBe('marketing');
    expect(templateCategory('something-new')).toBe('marketing');
  });
});

describe('sendBilledTemplateMessage', () => {
  it('charges the template category, then sends', async () => {
    const { db, calls } = makeDb({ data: [{ ok: true, charged: 0.2, transaction_id: 't1' }], error: null });
    sendTemplateMessage.mockResolvedValue({ messageId: 'wamid.1' });

    await expect(sendBilledTemplateMessage('acct-1', ARGS, db)).resolves.toEqual({ messageId: 'wamid.1' });
    expect(calls).toEqual([
      {
        fn: 'billing_charge_message',
        args: { p_account_id: 'acct-1', p_category: 'utility', p_reference: 'promo_july' },
      },
    ]);
    expect(sendTemplateMessage).toHaveBeenCalledWith(ARGS);
  });

  it('refuses to send when the wallet is too low', async () => {
    const { db } = makeDb({ data: [{ ok: false, charged: 0, transaction_id: null }], error: null });
    await expect(sendBilledTemplateMessage('acct-1', ARGS, db)).rejects.toBeInstanceOf(InsufficientBalanceError);
    expect(sendTemplateMessage).not.toHaveBeenCalled();
  });

  it('refunds the charge when Meta rejects the send, and rethrows', async () => {
    const { db, calls } = makeDb({ data: [{ ok: true, charged: 0.2, transaction_id: 't9' }], error: null });
    sendTemplateMessage.mockRejectedValue(new Error('Meta API error: 131026'));

    await expect(sendBilledTemplateMessage('acct-1', ARGS, db)).rejects.toThrow('131026');
    expect(calls[1]).toMatchObject({ fn: 'billing_refund', args: { p_transaction_id: 't9' } });
  });

  it('does not try to refund an uncharged send', async () => {
    const { db, calls } = makeDb({ data: [{ ok: true, charged: 0, transaction_id: null }], error: null });
    sendTemplateMessage.mockRejectedValue(new Error('boom'));
    await expect(sendBilledTemplateMessage('acct-1', ARGS, db)).rejects.toThrow('boom');
    expect(calls).toHaveLength(1);
  });

  it('fails open: a billing error or a missing database still sends, uncharged', async () => {
    sendTemplateMessage.mockResolvedValue({ messageId: 'wamid.2' });
    const errored = makeDb({ data: null, error: { message: 'function billing_charge_message does not exist' } });
    await expect(sendBilledTemplateMessage('a', ARGS, errored.db)).resolves.toEqual({ messageId: 'wamid.2' });
    const thrown = makeDb(new Error('network'));
    await expect(sendBilledTemplateMessage('a', ARGS, thrown.db)).resolves.toEqual({ messageId: 'wamid.2' });
    await expect(sendBilledTemplateMessage('a', ARGS, null)).resolves.toEqual({ messageId: 'wamid.2' });
  });
});
