// AG LABS: Brazilian mobile numbers exist in two spellings. Since 2016
// every mobile has a leading 9 (55 + DDD + 9XXXX-XXXX, 13 digits), but
// WhatsApp still identifies many older accounts without it (55 + DDD +
// XXXX-XXXX, 12 digits). A contact saved with the 9 and a reply arriving
// without it must be the same person, or the reply opens a duplicate
// contact and conversation.

/** Digits of the other spelling of a Brazilian mobile number, or null. */
export function brazilMobileVariant(digits: string): string | null {
  if (!digits.startsWith('55')) return null;
  const ddd = digits.slice(2, 4);
  if (!/^[1-9][1-9]$/.test(ddd)) return null;
  const local = digits.slice(4);
  // With the 9: 9 + 8 digits whose first digit marks a mobile (6–9).
  if (local.length === 9 && local[0] === '9' && /[6-9]/.test(local[1])) {
    return `55${ddd}${local.slice(1)}`;
  }
  // Without it: 8 digits starting with 6–9 (landlines start with 2–5).
  if (local.length === 8 && /[6-9]/.test(local[0])) {
    return `55${ddd}9${local}`;
  }
  return null;
}

/** True when the two digit strings are the same Brazilian mobile. */
export function isBrazilMobileVariant(a: string, b: string): boolean {
  return a !== b && brazilMobileVariant(a) === b;
}
