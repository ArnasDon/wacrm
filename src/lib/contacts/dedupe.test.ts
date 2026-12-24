import { describe, expect, it } from 'vitest';
import {
  dedupeByPhone,
  isExactMatch,
  normalizeKey,
  pickBestPhoneMatch,
} from './dedupe';

describe('normalizeKey', () => {
  it('strips every non-digit', () => {
    expect(normalizeKey('+1 (555) 123-4567')).toBe('15551234567');
    expect(normalizeKey('15551234567')).toBe('15551234567');
  });

  it('collapses different formats of the same number to one key', () => {
    expect(normalizeKey('+44 7911 123456')).toBe(normalizeKey('447911123456'));
  });
});

describe('isExactMatch', () => {
  it('treats different formatting of the same digits as exact', () => {
    expect(
      isExactMatch({ id: '1', phone: '+1 555-123-4567' }, '15551234567'),
    ).toBe(true);
  });

  it('is false for a trunk-variant (fuzzy) match', () => {
    expect(
      isExactMatch({ id: '1', phone: '37063949836' }, '370063949836'),
    ).toBe(false);
  });
});

describe('dedupeByPhone', () => {
  it('keeps the first occurrence and counts in-file duplicates', () => {
    const { unique, duplicates } = dedupeByPhone([
      { phone: '+1 555-1111', name: 'A' },
      { phone: '+1 (555) 1111', name: 'B' },
      { phone: '+1 555-2222', name: 'C' },
    ]);
    expect(unique.map((r) => r.name)).toEqual(['A', 'C']);
    expect(duplicates).toBe(1);
  });

  it('drops rows without a leading + (no country code), counted as invalid', () => {
    const { unique, duplicates, invalid } = dedupeByPhone([
      { phone: '4155551212', name: 'national' },
      { phone: '+14155551212', name: 'international' },
      { phone: '14155551212', name: 'digits with CC but no +' },
    ]);
    expect(unique.map((r) => r.name)).toEqual(['international']);
    expect(duplicates).toBe(0);
    expect(invalid).toBe(2);
  });

  it('drops rows with no digits, counted as invalid rather than duplicate', () => {
    const { unique, duplicates, invalid } = dedupeByPhone([
      { phone: '   ' },
      { phone: '+1 555-3333' },
    ]);
    expect(unique).toHaveLength(1);
    expect(duplicates).toBe(0);
    expect(invalid).toBe(1);
  });
});

describe('pickBestPhoneMatch', () => {
  it('maps an inbound number without trunk 0 to a contact stored with it', () => {
    const hit = pickBestPhoneMatch(
      [{ id: 'stored', phone: '370063949836' }],
      '37063949836',
    );
    expect(hit?.id).toBe('stored');
  });

  it('maps an inbound number with trunk 0 to a contact stored without it', () => {
    const hit = pickBestPhoneMatch(
      [{ id: 'stored', phone: '37063949836' }],
      '370063949836',
    );
    expect(hit?.id).toBe('stored');
  });

  it('returns null for numbers that only share the last 8 digits', () => {
    expect(
      pickBestPhoneMatch([{ id: 'nyc', phone: '12125551234' }], '13125551234'),
    ).toBeNull();
  });
});
