import { describe, expect, it } from 'vitest';
import {
  defaultPhoneCountryId,
  formatPhoneDisplay,
  phoneCountry,
  toInternationalPhone,
} from './phone-input';

const BR = phoneCountry('BR');
const PT = phoneCountry('PT');
const US = phoneCountry('US');

describe('toInternationalPhone', () => {
  it('keeps numbers that already carry the country code', () => {
    expect(toInternationalPhone('+55 (64) 99275-4255', BR)).toBe('5564992754255');
    expect(toInternationalPhone('+1 415 555 1212', BR)).toBe('14155551212');
    expect(toInternationalPhone('0055 64 99275-4255', BR)).toBe('5564992754255');
    expect(toInternationalPhone('5564992754255', BR)).toBe('5564992754255');
    expect(toInternationalPhone('556436211234', BR)).toBe('556436211234');
  });

  it('completes Brazilian national numbers', () => {
    expect(toInternationalPhone('(64) 99275-4255', BR)).toBe('5564992754255');
    expect(toInternationalPhone('64 3621-1234', BR)).toBe('556436211234');
    expect(toInternationalPhone('064 99275-4255', BR)).toBe('5564992754255');
    expect(toInternationalPhone('0 41 64 99275-4255', BR)).toBe('5564992754255');
    expect(toInternationalPhone('64.99275.4255', BR)).toBe('5564992754255');
    // DDD 55 (RS) is a national number, not a country code.
    expect(toInternationalPhone('(55) 99123-4567', BR)).toBe('5555991234567');
  });

  it('refuses what it cannot read safely', () => {
    expect(toInternationalPhone('99275-4255', BR)).toBeNull(); // no area code
    expect(toInternationalPhone('(10) 99275-4255', BR)).toBeNull(); // invalid DDD
    expect(toInternationalPhone('ligar depois', BR)).toBeNull();
    expect(toInternationalPhone('', BR)).toBeNull();
    // Without a default country the + stays mandatory (upstream #586).
    expect(toInternationalPhone('(64) 99275-4255', null)).toBeNull();
    expect(toInternationalPhone('4155551212', null)).toBeNull();
  });

  it('completes other countries by their own lengths', () => {
    expect(toInternationalPhone('912 345 678', PT)).toBe('351912345678');
    expect(toInternationalPhone('(415) 555-1212', US)).toBe('14155551212');
    expect(toInternationalPhone('64 99275-4255', PT)).toBeNull();
  });

  it('picks Brazil for the Portuguese app only', () => {
    expect(defaultPhoneCountryId('pt')).toBe('BR');
    expect(defaultPhoneCountryId('en')).toBeNull();
  });
});

describe('formatPhoneDisplay', () => {
  it('groups Brazilian numbers however they were stored', () => {
    expect(formatPhoneDisplay('5564992754255')).toBe('+55 64 99275-4255');
    expect(formatPhoneDisplay('+55 64 99275-4255')).toBe('+55 64 99275-4255');
    expect(formatPhoneDisplay('+556493049853')).toBe('+55 64 9304-9853');
  });

  it('adds the + to digits-only numbers and keeps typed formatting', () => {
    expect(formatPhoneDisplay('37063949836')).toBe('+37063949836');
    expect(formatPhoneDisplay('+1 (415) 555-1212')).toBe('+1 (415) 555-1212');
    expect(formatPhoneDisplay('')).toBe('');
    expect(formatPhoneDisplay('abc')).toBe('abc');
  });
});
