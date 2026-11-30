import { describe, expect, it, vi } from 'vitest';
import { evolutionPhoneInfo } from './phone';

const client = (info: unknown) =>
  ({ fetchInstance: vi.fn().mockResolvedValue(info) }) as never;

describe('evolutionPhoneInfo', () => {
  it('returns the linked number in Meta phone-info shape', async () => {
    expect(
      await evolutionPhoneInfo(
        { phoneNumberId: 'evo:wacrm-abc' },
        client({
          state: 'open',
          phoneNumber: '5511999990000',
          profileName: 'Loja',
        })
      )
    ).toEqual({
      id: 'evo:wacrm-abc',
      display_phone_number: '+5511999990000',
      verified_name: 'Loja',
    });
  });

  it('throws when not linked, missing or misconfigured', async () => {
    await expect(
      evolutionPhoneInfo(
        { phoneNumberId: 'evo:wacrm-abc' },
        client({ state: 'connecting' })
      )
    ).rejects.toThrow('not connected');
    await expect(
      evolutionPhoneInfo({ phoneNumberId: 'evo:wacrm-abc' }, client(null))
    ).rejects.toThrow('not found');
    await expect(
      evolutionPhoneInfo({ phoneNumberId: 'evo:wacrm-abc' }, null)
    ).rejects.toThrow('not configured');
    await expect(
      evolutionPhoneInfo({ phoneNumberId: '123' }, null)
    ).rejects.toThrow('Invalid');
  });
});
