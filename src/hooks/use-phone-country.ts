'use client';

// AG LABS: the country a typed number without + belongs to (Brazil in the
// Portuguese app). See src/lib/contacts/phone-input.ts.
import { useLocale } from 'next-intl';
import {
  defaultPhoneCountryId,
  formatPhoneDisplay,
  phoneCountry,
  toInternationalPhone,
  type PhoneCountry,
} from '@/lib/contacts/phone-input';

export function usePhoneCountry(): PhoneCountry | null {
  return phoneCountry(defaultPhoneCountryId(useLocale()));
}

/** The number as it will be saved (+55 64 99275-4255), or null. */
export function readPhoneInput(raw: string, country: PhoneCountry | null): string | null {
  const digits = toInternationalPhone(raw, country);
  return digits ? formatPhoneDisplay(`+${digits}`) : null;
}
