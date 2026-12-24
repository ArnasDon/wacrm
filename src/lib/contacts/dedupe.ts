import {
  normalizePhone,
  parseInternationalPhone,
  phonesMatch,
} from '@/lib/whatsapp/phone-utils';

export function normalizeKey(phone: string): string {
  return normalizePhone(phone);
}

export interface ExistingContact {
  id: string;
  phone: string;
  name?: string | null;
  [key: string]: unknown;
}

export function pickBestPhoneMatch<T extends { phone: string }>(
  candidates: T[],
  phone: string,
): T | null {
  const key = normalizeKey(phone);
  return (
    candidates.find((c) => normalizeKey(c.phone) === key) ??
    candidates.find((c) => phonesMatch(c.phone, phone)) ??
    null
  );
}

export function isExactMatch(existing: ExistingContact, phone: string): boolean {
  return normalizeKey(existing.phone) === normalizeKey(phone);
}

export function dedupeByPhone<T extends { phone: string }>(
  rows: T[],
): { unique: T[]; duplicates: number; invalid: number } {
  const seen = new Set<string>();
  const unique: T[] = [];
  let duplicates = 0;
  let invalid = 0;

  for (const row of rows) {
    const key = parseInternationalPhone(row.phone);
    if (!key) {
      invalid++;
      continue;
    }
    if (seen.has(key)) {
      duplicates++;
      continue;
    }
    seen.add(key);
    unique.push(row);
  }

  return { unique, duplicates, invalid };
}
