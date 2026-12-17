/**
 * CSV parsing for the contacts import modal. Shared + unit-tested so
 * tag-column handling stays aligned with phone/name/email/company.
 */

import { cleanPhone, isValidContactPhone } from './dedupe';

export interface ParsedContactRow {
  /** Row number as a spreadsheet shows it: the header is row 1. */
  line: number;
  phone: string;
  name?: string;
  email?: string;
  company?: string;
  /** Tag names from the optional tags column (comma/semicolon separated). */
  tagNames: string[];
  /** An address that is not valid: the contact is imported without it. */
  discardedEmail?: string;
}

/** A row that cannot become a contact, and why. */
export interface RejectedContactRow {
  line: number;
  reason: 'missingPhone' | 'invalidPhone';
  /** What the phone cell said, or the name when there was no phone. */
  value: string;
}

/** Split a CSV cell into unique tag names (case-insensitive de-dupe). */
export function parseTagCell(value: string | undefined): string[] {
  if (!value?.trim()) return [];

  const seen = new Set<string>();
  const names: string[] = [];

  for (const part of value.split(/[,;]/)) {
    const name = part.trim();
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    names.push(name);
  }

  return names;
}

export interface ParseContactCsvResult {
  rows: ParsedContactRow[];
  rejected: RejectedContactRow[];
  /** False when no header names the phone, so nothing could be read. */
  hasPhoneColumn: boolean;
  /** True when the CSV header includes a tags column. */
  hasTagsColumn: boolean;
  /** True when the CSV header includes a company column. */
  hasCompanyColumn: boolean;
}

/**
 * Header names accepted for each column, without accents or capitals. They
 * include the ones the import dialog shows in every language, and the English
 * ones the export writes.
 */
const HEADERS = {
  phone: [
    'phone', 'phone number', 'mobile', 'mobile phone', 'mobile number', 'cell phone', 'whatsapp', 'whatsapp number',
    'telefono', 'numero de telefono', 'telefono movil', 'telefono celular', 'celular', 'numero de celular',
    'movil', 'numero movil', 'numero de whatsapp', '전화번호', '전화', '휴대폰', '휴대폰 번호', '휴대전화',
  ],
  /** Only when nothing else names the phone: it may number the rows. */
  number: ['numero', 'number', '번호'],
  name: ['name', 'full name', 'nombre', 'nombre completo', '이름'],
  email: ['email', 'e mail', 'correo', 'correo electronico', '이메일'],
  company: ['company', 'empresa', '회사'],
  tags: ['tags', 'etiquetas', '태그'],
};

function headerKey(header: string): string {
  return header
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** The export protects cells from spreadsheet formulas with a leading `'`. */
function cleanCell(value: string | undefined): string {
  return (value ?? '').trim().replace(/^'/, '');
}

/**
 * Text of a CSV file. Excel in Spanish still saves in Windows-1252, where
 * reading «teléfono» as UTF-8 would break the header.
 */
export function decodeCsv(bytes: ArrayBuffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

export function parseContactCsv(text: string): ParseContactCsvResult {
  const content = text.replace(/^﻿/, '');
  const [header = [], ...records] = parseRecords(content, detectDelimiter(content));
  const keys = header.map((cell) => headerKey(cleanCell(cell)));
  const column = (names: string[]) => keys.findIndex((key) => names.includes(key));

  const named = column(HEADERS.phone);
  const phoneIdx = named >= 0 ? named : column(HEADERS.number);
  const nameIdx = column(HEADERS.name);
  const emailIdx = column(HEADERS.email);
  const companyIdx = column(HEADERS.company);
  const tagsIdx = column(HEADERS.tags);

  const rows: ParsedContactRow[] = [];
  const rejected: RejectedContactRow[] = [];
  const result = {
    rows,
    rejected,
    hasPhoneColumn: phoneIdx >= 0,
    hasTagsColumn: phoneIdx >= 0 && tagsIdx >= 0,
    hasCompanyColumn: phoneIdx >= 0 && companyIdx >= 0,
  };
  if (phoneIdx < 0) return result;

  records.forEach((values, i) => {
    if (values.every((value) => !value.trim())) return;
    const line = i + 2;
    const cell = (index: number) => (index >= 0 ? cleanCell(values[index]) : '');
    const phone = cleanPhone(cell(phoneIdx));
    const name = cell(nameIdx) || undefined;
    if (!phone || !isValidContactPhone(phone)) {
      rejected.push({ line, reason: phone ? 'invalidPhone' : 'missingPhone', value: phone || name || '' });
      return;
    }

    const email = cell(emailIdx);
    const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
    rows.push({
      line,
      phone,
      name,
      email: validEmail ? email : undefined,
      company: cell(companyIdx) || undefined,
      tagNames: parseTagCell(cell(tagsIdx)),
      ...(email && !validEmail ? { discardedEmail: email } : {}),
    });
  });

  return result;
}

/** Excel separates with semicolons where the comma is the decimal sign. */
function detectDelimiter(text: string): string {
  const header = text.slice(0, text.search(/\r?\n|$/)).replace(/"[^"]*"/g, '');
  const count = (delimiter: string) => header.split(delimiter).length;
  return [',', ';', '\t'].reduce((best, next) => (count(next) > count(best) ? next : best));
}

/** CSV records (RFC 4180): quoted cells may hold separators, `""` and line breaks. */
function parseRecords(text: string, delimiter: string): string[][] {
  const records: string[][] = [];
  let record: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (inQuotes) {
      if (char !== '"') current += char;
      else if (text[i + 1] === '"') {
        current += '"';
        i++;
      } else inQuotes = false;
    } else if (char === '"' && !current.trim()) {
      // Only at the start of a cell: a loose quote inside one is just text.
      current = '';
      inQuotes = true;
    } else if (char === delimiter) {
      record.push(current);
      current = '';
    } else if (char === '\n') {
      records.push([...record, current]);
      record = [];
      current = '';
    } else if (char !== '\r') {
      current += char;
    }
  }
  if (current || record.length > 0) records.push([...record, current]);
  return records;
}
