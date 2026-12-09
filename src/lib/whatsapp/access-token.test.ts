import { describe, expect, it, vi } from 'vitest';

vi.mock('./encryption', () => ({ decrypt: vi.fn((value: string) => {
  if (value === 'broken') throw new Error('Invalid encrypted token');
  return 'stored-plaintext';
}) }));

import { resolveAccessTokenForSave } from './access-token';

const stored = { phone_number_id: '111', waba_id: '222', access_token: 'encrypted' };

describe('shared WhatsApp credentials', () => {
  it('reuses a saved token for the unchanged workspace connection', () => {
    expect(resolveAccessTokenForSave(undefined, stored, '111', '222')).toBe('stored-plaintext');
  });
  it('allows explicit token rotation', () => {
    expect(resolveAccessTokenForSave(' replacement ', stored, '111', '222')).toBe('replacement');
  });
  it.each([null, { ...stored, phone_number_id: '333' }, { ...stored, waba_id: '444' }])('requires credentials for a new identity', previous => {
    expect(() => resolveAccessTokenForSave(undefined, previous, '111', '222')).toThrow();
  });
  it('rejects explicit empty replacements and damaged stored credentials', () => {
    expect(() => resolveAccessTokenForSave('', stored, '111', '222')).toThrow();
    expect(() => resolveAccessTokenForSave(undefined, { ...stored, access_token: 'broken' }, '111', '222')).toThrow();
  });
});
