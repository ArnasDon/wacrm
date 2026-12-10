/**
 * CSV parsing for the contacts import modal. Shared + unit-tested so
 * tag-column handling stays aligned with phone/name/email/company.
 */

export interface ParsedContactRow {
  phone: string;
  name?: string;
  email?: string;
  company?: string;
  location?: string;
  /** Tag names from the optional `tags` column (comma/semicolon separated). */
  tagNames: string[];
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
  /**
   * True when the CSV header includes the required `phone` column.
   * `rows` is empty both when the column is missing and when the file
   * simply has no usable data rows; callers that need to tell those
   * apart (to pick the right error message) read this flag.
   */
  hasPhoneColumn: boolean;
  /** True when the CSV header includes a `tags` column. */
  hasTagsColumn: boolean;
  /** True when the CSV header includes a `company` column. */
  hasCompanyColumn: boolean;
}

export function combineImportPhone(phone: string, countryCode?: string): string {
  const value = phone.trim();
  if (!countryCode?.trim()) return value;
  const code = countryCode.trim().replace(/^\+/, '');
  const number = value.replace(/[\s().-]/g, '');
  if (!/^[1-9]\d{0,2}$/.test(code) || !number) return '';
  if (number.startsWith('+')) return number.startsWith('+' + code) ? value : '';
  if (!/^\d+$/.test(number)) return '';
  return '+' + code + number;
}

export function parseContactRows(table: readonly (readonly string[])[]): ParseContactCsvResult {
  const empty = { rows: [], hasPhoneColumn: false, hasTagsColumn: false, hasCompanyColumn: false };
  if (table.length < 2) return empty;
  const headers = table[0].map(value => value.trim().toLowerCase().replace(/["']/g, '').replace(/[\s-]+/g, '_'));
  const phoneIdx = headers.findIndex(value => ['phone', 'phone_number', 'mobile', 'mobile_number'].includes(value));
  if (phoneIdx < 0) return empty;
  const countryIdx = headers.findIndex(value => ['country_code', 'countrycode', 'dial_code', 'dialcode'].includes(value));
  const nameIdx = headers.indexOf('name');
  const emailIdx = headers.indexOf('email');
  const companyIdx = headers.indexOf('company');
  const locationIdx = headers.indexOf('location');
  const tagsIdx = headers.indexOf('tags');
  const rows: ParsedContactRow[] = [];
  for (const values of table.slice(1)) {
    if (values.every(value => !value.trim())) continue;
    const phone = values[phoneIdx]?.replace(/["']/g, '').trim() ?? '';
    rows.push({
      phone: combineImportPhone(phone, countryIdx >= 0 ? values[countryIdx] : undefined),
      name: nameIdx >= 0 ? values[nameIdx]?.replace(/["']/g, '').trim() || undefined : undefined,
      email: emailIdx >= 0 ? values[emailIdx]?.replace(/["']/g, '').trim() || undefined : undefined,
      company: companyIdx >= 0 ? values[companyIdx]?.replace(/["']/g, '').trim() || undefined : undefined,
      ...(locationIdx >= 0 ? { location: values[locationIdx]?.trim() || undefined } : {}),
      tagNames: tagsIdx >= 0 ? parseTagCell(values[tagsIdx]?.replace(/["']/g, '')) : [],
    });
  }
  return { rows, hasPhoneColumn: true, hasTagsColumn: tagsIdx >= 0, hasCompanyColumn: companyIdx >= 0 };
}

export function parseContactCsv(text: string): ParseContactCsvResult {
  const lines = text.replace(/^\uFEFF/, '').trim().split(/\r?\n/).filter(line => line.trim());
  const delimiter = detectDelimiter(lines[0] ?? '');
  return parseContactRows(lines.map(line => parseCsvLine(line, delimiter)));
}

/**
 * Excel writes ";" instead of "," where the decimal separator is a comma
 * (pt-BR, es, most of Europe), and some exports use tabs. Pick the one the
 * header line uses most, outside quotes; "," when there is none.
 */
function detectDelimiter(header: string): string {
  const counts: Record<string, number> = { ',': 0, ';': 0, '\t': 0 };
  let inQuotes = false;
  for (const char of header) {
    if (char === '"') inQuotes = !inQuotes;
    else if (!inQuotes && char in counts) counts[char]++;
  }
  let best = ',';
  for (const d of [';', '\t']) if (counts[d] > counts[best]) best = d;
  return best;
}

/** Simple CSV line parse (handles quoted fields). */
function parseCsvLine(line: string, delimiter = ','): string[] {
  const values: string[] = [];
  let current = '';
  let inQuotes = false;

  for (const char of line) {
    if (char === '"') {
      inQuotes = !inQuotes;
    } else if (char === delimiter && !inQuotes) {
      values.push(current.trim());
      current = '';
    } else {
      current += char;
    }
  }
  values.push(current.trim());
  return values;
}
