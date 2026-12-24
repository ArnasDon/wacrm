import { describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  markWhatsappConfigRegisteredFromInbound: vi.fn(),
}));

vi.mock('@/lib/db/repositories/whatsapp.repo', () => ({
  markWhatsappConfigRegisteredFromInbound:
    mocks.markWhatsappConfigRegisteredFromInbound,
}));

import { markRegisteredFromInbound } from './registration-from-inbound';

describe('markRegisteredFromInbound', () => {
  it('delegates to markWhatsappConfigRegisteredFromInbound with accountId, configId, and timestamp', async () => {
    mocks.markWhatsappConfigRegisteredFromInbound.mockResolvedValue(undefined);
    const at = new Date('2026-12-09T10:00:00Z');

    await markRegisteredFromInbound('acct-1', 'cfg-1', at);

    expect(mocks.markWhatsappConfigRegisteredFromInbound).toHaveBeenCalledWith(
      'acct-1',
      'cfg-1',
      at,
    );
  });

  it('never throws, so a failed update cannot drop the inbound message', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.markWhatsappConfigRegisteredFromInbound.mockRejectedValueOnce(
      new Error('denied'),
    );
    await expect(
      markRegisteredFromInbound('acct-1', 'cfg-1'),
    ).resolves.toBeUndefined();
    mocks.markWhatsappConfigRegisteredFromInbound.mockRejectedValueOnce(
      new Error('network'),
    );
    await expect(
      markRegisteredFromInbound('acct-1', 'cfg-1'),
    ).resolves.toBeUndefined();
    expect(spy).toHaveBeenCalledTimes(2);
    spy.mockRestore();
  });
});
