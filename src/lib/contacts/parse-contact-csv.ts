/**
 * CSV parsing for the contacts import modal. Shared + unit-tested so
 * tag-column handling stays aligned with phone/name/email/company.
 *
 * AG LABS: files come from Excel, Google Contacts and other CRMs, not
 * only from our template. So the parser reads the column names people
 * actually use (Telefone, Nome, E-mail, Empresa, Etiquetas, Google's
 * "Phone 1 - Value"…), Excel's `;` separator and BOM, and quoted cells
 * with commas, quotes or line breaks inside.
 */

export interface ParsedContactRow {
  phone: string;
  name?: string;
  email?: string;
  company?: string;
  /** Tag names from the optional `tags` column (comma/semicolon separated). */
  tagNames: string[];
}

/** Split a CSV cell into unique tag names (case-insensitive de-dupe). */
export function parseTagCell(value: string | undefined): string[] {
  if (!value?.trim()) return [];

  const seen = new Set<string>();
  const names: string[] = [];

  // `:::` is how Google Contacts joins labels; "* myContacts" and
  // "* starred" are Google's own system labels, not the user's.
  for (const part of value.split(/[,;]|:::/)) {
    const name = part.trim();
    if (!name || name.startsWith('* ')) continue;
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
  /** The header cells as written in the file, for error messages. */
  headers: string[];
}

/** Lowercase, no accents, words separated by single spaces. */
function headerKey(header: string): string {
  return header
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const ALIASES = {
  phone: [
    'phone', 'telefone', 'celular', 'whatsapp', 'whats', 'fone', 'tel', 'cel',
    'numero', 'numero de telefone', 'telefone celular', 'phone number',
    'mobile', 'mobile phone', 'phone 1 value', 'telefone 1 valor',
  ],
  name: ['name', 'nome', 'nome completo', 'full name', 'display name', 'contato', 'cliente'],
  firstName: ['first name', 'given name', 'primeiro nome'],
  middleName: ['middle name', 'nome do meio'],
  lastName: ['last name', 'family name', 'sobrenome', 'ultimo nome'],
  email: [
    'email', 'e mail', 'email address', 'endereco de email', 'endereco de e mail',
    'e mail 1 value', 'email 1 value',
  ],
  company: [
    'company', 'empresa', 'nome da empresa', 'organizacao', 'organization',
    'organization name', 'organization 1 name',
  ],
  tags: ['tags', 'tag', 'etiquetas', 'etiqueta', 'marcadores', 'labels', 'grupos', 'grupo'],
} as const;

function findColumn(keys: string[], aliases: readonly string[]): number {
  for (const alias of aliases) {
    const idx = keys.indexOf(alias);
    if (idx >= 0) return idx;
  }
  return -1;
}

/** Prefer the named phone fields, then the remaining phone columns. */
function findPhoneColumns(keys: string[]): number[] {
  const aliases: readonly string[] = ALIASES.phone;
  const fallback = aliases.length;
  return keys
    .map((key, index) => {
      const alias = aliases.indexOf(key);
      return { key, index, priority: alias < 0 ? fallback : alias };
    })
    .filter(({ key, priority }) =>
      priority < fallback ||
      (/\b(phone|telefone|celular|whatsapp)\b/.test(key) &&
        !/\b(label|rotulo|tipo|type)\b/.test(key)),
    )
    .sort((a, b) => a.priority - b.priority)
    .map(({ index }) => index);
}

/** The separator Excel or the exporting tool used: `,`, `;` or tab. */
export function detectDelimiter(text: string): string {
  const firstLine = text.split(/\r\n|\n|\r/).find((l) => l.trim()) ?? '';
  let best = ',';
  let bestCount = 0;
  for (const candidate of [',', ';', '\t']) {
    let count = 0;
    let inQuotes = false;
    for (const ch of firstLine) {
      if (ch === '"') inQuotes = !inQuotes;
      else if (ch === candidate && !inQuotes) count++;
    }
    if (count > bestCount) {
      best = candidate;
      bestCount = count;
    }
  }
  return best;
}

/**
 * RFC 4180 records: quoted cells may hold the separator, line breaks and
 * doubled quotes (""). Rows of only empty cells are dropped.
 */
export function parseCsvRecords(text: string, delimiter = detectDelimiter(text)): string[][] {
  const records: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  const endCell = () => {
    row.push(cell.trim());
    cell = '';
  };
  const endRow = () => {
    endCell();
    if (row.some((c) => c !== '')) records.push(row);
    row = [];
  };

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      endCell();
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      endRow();
    } else {
      cell += ch;
    }
  }
  if (cell !== '' || row.length > 0) endRow();
  return records;
}

/**
 * Text of an uploaded file. UTF-8 first; Excel's "CSV (separado por
 * vírgulas)" is Windows-1252, which would turn "João" into "Jo�o".
 */
export function decodeCsvBytes(bytes: ArrayBuffer | Uint8Array): string {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    text = new TextDecoder('windows-1252').decode(bytes);
  }
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

export function parseContactCsv(text: string): ParseContactCsvResult {
  const clean = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const records = parseCsvRecords(clean);
  const headers = records[0] ?? [];
  const empty = {
    rows: [],
    hasPhoneColumn: false,
    hasTagsColumn: false,
    hasCompanyColumn: false,
    headers,
  };
  if (records.length < 2) {
    return { ...empty, hasPhoneColumn: records.length === 1 && findPhoneColumns(headers.map(headerKey)).length > 0 };
  }

  const keys = headers.map(headerKey);
  const phoneColumns = findPhoneColumns(keys);
  if (phoneColumns.length === 0) return empty;

  const nameIdx = findColumn(keys, ALIASES.name);
  const firstIdx = findColumn(keys, ALIASES.firstName);
  const middleIdx = findColumn(keys, ALIASES.middleName);
  const lastIdx = findColumn(keys, ALIASES.lastName);
  const emailIdx = findColumn(keys, ALIASES.email);
  const companyIdx = findColumn(keys, ALIASES.company);
  const tagsIdx = findColumn(keys, ALIASES.tags);

  const cell = (values: string[], idx: number) =>
    idx >= 0 ? values[idx]?.trim() || undefined : undefined;
  // Google joins several values of one field with " ::: ".
  const first = (value: string | undefined) => value?.split(':::').map((part) => part.trim()).find(Boolean);
  const nameKey = (value: string) => ` ${value.normalize('NFC').toLowerCase().replace(/\s+/g, ' ')}`;

  const rows: ParsedContactRow[] = records.slice(1).map((values) => {
    // A row with no usable phone is pushed through rather than dropped
    // here — dedupeByPhone (shared with the webhook/manual-form paths)
    // already treats an empty normalized key as invalid, and counting
    // it there means the import result can tell the user "N contacts
    // had no phone" instead of the row just vanishing with the total
    // row count silently short of what's actually in the file.
    const base =
      cell(values, nameIdx) ??
      ([cell(values, firstIdx), cell(values, middleIdx)].filter(Boolean).join(' ') || undefined);
    const last = cell(values, lastIdx);
    // "Nome" + "Sobrenome" are joined; a full name that already ends
    // with the surname (Google's Name + Family Name) is kept as is.
    const name =
      base && last && !nameKey(base).endsWith(nameKey(last))
        ? `${base} ${last}`
        : (base ?? last);
    return {
      phone: phoneColumns.map((idx) => first(cell(values, idx))).find(Boolean) ?? '',
      name,
      email: first(cell(values, emailIdx)),
      company: cell(values, companyIdx),
      tagNames: tagsIdx >= 0 ? parseTagCell(values[tagsIdx]) : [],
    };
  });

  return {
    rows,
    hasPhoneColumn: true,
    hasTagsColumn: tagsIdx >= 0,
    hasCompanyColumn: companyIdx >= 0,
    headers,
  };
}
