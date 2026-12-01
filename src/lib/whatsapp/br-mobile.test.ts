import { describe, expect, it } from 'vitest';
import { brazilMobileVariant, isBrazilMobileVariant } from './br-mobile';
import { phoneVariants, phonesMatch } from './phone-utils';

describe('brazilMobileVariant', () => {
  it('drops and adds the leading 9 of mobiles', () => {
    expect(brazilMobileVariant('5564992754255')).toBe('556492754255');
    expect(brazilMobileVariant('556492754255')).toBe('5564992754255');
    expect(brazilMobileVariant('5511987654321')).toBe('551187654321');
  });

  it('leaves landlines, other countries and odd lengths alone', () => {
    expect(brazilMobileVariant('556432154255')).toBeNull(); // landline
    expect(brazilMobileVariant('5564932754255')).toBeNull(); // 9 + landline digit
    expect(brazilMobileVariant('14155552671')).toBeNull();
    expect(brazilMobileVariant('5506992754255')).toBeNull(); // invalid DDD
    expect(brazilMobileVariant('55649927542')).toBeNull();
  });

  it('is used by phoneVariants and phonesMatch', () => {
    expect(phoneVariants('556492754255')).toContain('5564992754255');
    expect(phoneVariants('5564992754255')).toContain('556492754255');
    expect(phonesMatch('+55 64 99275-4255', '556492754255')).toBe(true);
    expect(isBrazilMobileVariant('556492754255', '556492754255')).toBe(false);
  });
});
