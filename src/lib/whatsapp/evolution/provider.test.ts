import { describe, expect, it } from 'vitest';
import {
  evolutionInstanceFromPhoneNumberId,
  evolutionInstanceNameForAccount,
  evolutionPhoneNumberId,
  isEvolutionPhoneNumberId,
  isValidEvolutionInstanceName,
  whatsappProviderOf,
} from './provider';

const ACCOUNT_ID = '3F2504E0-4F89-11D3-9A0C-0305E82C3301';

describe('evolutionInstanceNameForAccount', () => {
  it('derives a stable, valid name from the account id', () => {
    const name = evolutionInstanceNameForAccount(ACCOUNT_ID);
    expect(name).toBe('wacrm-3f2504e04f8911d39a0c0305e82c3301');
    expect(isValidEvolutionInstanceName(name)).toBe(true);
    expect(evolutionInstanceNameForAccount(ACCOUNT_ID)).toBe(name);
  });
});

describe('isValidEvolutionInstanceName', () => {
  it('matches the database CHECK constraint', () => {
    expect(isValidEvolutionInstanceName('abc')).toBe(true);
    expect(isValidEvolutionInstanceName('ab')).toBe(false);
    expect(isValidEvolutionInstanceName('-abc')).toBe(false);
    expect(isValidEvolutionInstanceName('Abc')).toBe(false);
    expect(isValidEvolutionInstanceName('a'.repeat(64))).toBe(false);
    expect(isValidEvolutionInstanceName('a'.repeat(63))).toBe(true);
  });
});

describe('evolution phone_number_id', () => {
  it('round-trips an instance name', () => {
    const id = evolutionPhoneNumberId('wacrm-abc');
    expect(id).toBe('evo:wacrm-abc');
    expect(isEvolutionPhoneNumberId(id)).toBe(true);
    expect(evolutionInstanceFromPhoneNumberId(id)).toBe('wacrm-abc');
  });

  it('rejects invalid instance names', () => {
    expect(() => evolutionPhoneNumberId('Bad Name')).toThrow();
    expect(evolutionInstanceFromPhoneNumberId('evo:Bad Name')).toBeNull();
  });

  it('treats Meta ids as not Evolution', () => {
    expect(isEvolutionPhoneNumberId('106540352242922')).toBe(false);
    expect(isEvolutionPhoneNumberId(undefined)).toBe(false);
    expect(evolutionInstanceFromPhoneNumberId('106540352242922')).toBeNull();
  });
});

describe('whatsappProviderOf', () => {
  it('defaults rows without a provider to meta', () => {
    expect(whatsappProviderOf({ phone_number_id: '106540352242922' })).toBe(
      'meta'
    );
    expect(whatsappProviderOf({ phone_number_id: '1', provider: null })).toBe(
      'meta'
    );
  });

  it('detects evolution rows', () => {
    expect(
      whatsappProviderOf({
        phone_number_id: 'evo:wacrm-abc',
        provider: 'evolution',
      })
    ).toBe('evolution');
    expect(whatsappProviderOf({ phone_number_id: 'evo:wacrm-abc' })).toBe(
      'evolution'
    );
  });
});
