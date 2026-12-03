// AG LABS: phone numbers as people type them and as spreadsheets export
// them. Upstream requires a leading `+` everywhere (issue #586: a national
// number must not be delivered to whichever country its digits spell).
// A Brazilian team types "(64) 99275-4255" and exports contacts without
// the +55, so every form and CSV import failed. With an explicit default
// country the number is completed here and shown back before it is saved,
// which keeps #586's guarantee: nothing is guessed silently.
import { isValidE164, normalizePhone, parseInternationalPhone } from '@/lib/whatsapp/phone-utils';

export interface PhoneCountry {
  /** ISO 3166-1 alpha-2. */
  id: string;
  /** Calling code digits, without +. */
  code: string;
  /** Lengths a national number (trunk 0 removed) can have. */
  nationalLengths: number[];
}

export const PHONE_COUNTRIES: PhoneCountry[] = [
  { id: 'BR', code: '55', nationalLengths: [10, 11] },
  { id: 'PT', code: '351', nationalLengths: [9] },
  { id: 'US', code: '1', nationalLengths: [10] },
  { id: 'ES', code: '34', nationalLengths: [9] },
  { id: 'AR', code: '54', nationalLengths: [10, 11] },
  { id: 'MX', code: '52', nationalLengths: [10] },
];

export function phoneCountry(id: string | null | undefined): PhoneCountry | null {
  return PHONE_COUNTRIES.find((c) => c.id === id) ?? null;
}

/** The country a number without + belongs to, for this app's language. */
export function defaultPhoneCountryId(locale: string | null | undefined): string | null {
  return locale === 'pt' ? 'BR' : null;
}

/**
 * Digits of the international number, or null when it can't be read
 * safely. With `+` (or the 00 international prefix) the number is taken
 * as is. Without it, `country` completes a national number; with no
 * country a national number is refused, as upstream does.
 */
export function toInternationalPhone(
  raw: string | null | undefined,
  country: PhoneCountry | null,
): string | null {
  if (!raw?.trim()) return null;
  const compact = raw.trim().replace(/[\s().\-/]/g, '');
  if (compact.startsWith('+')) return parseInternationalPhone(compact);
  if (!/^\d+$/.test(compact)) return null;
  if (compact.startsWith('00')) return parseInternationalPhone(`+${compact.slice(2)}`);
  if (!country) return null;

  let digits = compact;
  // Already international, only missing the +: "5564992754255".
  if (
    digits.startsWith(country.code) &&
    country.nationalLengths.includes(digits.length - country.code.length)
  ) {
    return isValidE164(digits) ? digits : null;
  }
  if (digits.startsWith('0')) {
    digits = digits.slice(1);
    // Brazil dials long distance as 0 + carrier (2 digits) + area code.
    if (
      country.id === 'BR' &&
      !country.nationalLengths.includes(digits.length) &&
      country.nationalLengths.includes(digits.length - 2)
    ) {
      digits = digits.slice(2);
    }
  }
  if (!country.nationalLengths.includes(digits.length)) return null;
  if (country.id === 'BR' && !/^[1-9][1-9]/.test(digits)) return null;
  const full = country.code + digits;
  return isValidE164(full) ? full : null;
}

/**
 * A stored number as people read it. Brazilian numbers get their usual
 * grouping (+55 64 99275-4255); others keep what was typed, or + digits
 * when only digits were stored (contacts created by WhatsApp).
 */
export function formatPhoneDisplay(raw: string | null | undefined): string {
  if (!raw) return '';
  const digits = normalizePhone(raw);
  if (digits.startsWith('55') && (digits.length === 12 || digits.length === 13)) {
    const ddd = digits.slice(2, 4);
    const local = digits.slice(4);
    const split = local.length - 4;
    return `+55 ${ddd} ${local.slice(0, split)}-${local.slice(split)}`;
  }
  const trimmed = raw.trim();
  if (trimmed.startsWith('+')) return trimmed;
  return isValidE164(digits) ? `+${digits}` : trimmed;
}
