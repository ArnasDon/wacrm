import { combineImportPhone, parseContactCsv, parseContactRows, type ParseContactCsvResult } from './parse-contact-csv';

export const CONTACT_FILE_ACCEPT = '.csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export const MAX_CONTACT_FILE_BYTES = 5 * 1024 * 1024;
export const MAX_CONTACT_FILE_ROWS = 10_000;
export const CONTACT_TEMPLATE_URL = '/api/contacts/import-template';

export type ContactFileErrorCode = 'unsupportedFile' | 'fileTooLarge' | 'tooManyRows' | 'invalidWorkbook';

export class ContactFileError extends Error {
  constructor(public readonly code: ContactFileErrorCode) {
    super(code);
  }
}

interface ImportFile {
  name: string;
  size: number;
  text(): Promise<string>;
  arrayBuffer(): Promise<ArrayBuffer>;
}

function cellText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return Number.isSafeInteger(value) ? String(value) : '';
  if (value && typeof value === 'object' && 'richText' in value && Array.isArray(value.richText)) {
    return value.richText.map(part => typeof part?.text === 'string' ? part.text : '').join('');
  }
  return '';
}

export async function parseContactFile(file: ImportFile, countryCode?: string): Promise<ParseContactCsvResult> {
  if (file.size > MAX_CONTACT_FILE_BYTES) throw new ContactFileError('fileTooLarge');
  const extension = file.name.split('.').pop()?.toLowerCase();
  let result: ParseContactCsvResult;
  if (extension === 'csv') {
    result = parseContactCsv(await file.text());
  } else if (extension === 'xlsx') {
    try {
      const { readSheet } = await import('read-excel-file/universal-single-thread');
      const rows = await readSheet(await file.arrayBuffer(), 1);
      if (rows.length > MAX_CONTACT_FILE_ROWS + 1) throw new ContactFileError('tooManyRows');
      if (rows.some(row => row.length > 32)) throw new ContactFileError('invalidWorkbook');
      result = parseContactRows(rows.map(row => row.map(cellText)));
    } catch (error) {
      if (error instanceof ContactFileError) throw error;
      throw new ContactFileError('invalidWorkbook');
    }
  } else {
    throw new ContactFileError('unsupportedFile');
  }
  if (result.rows.length > MAX_CONTACT_FILE_ROWS) throw new ContactFileError('tooManyRows');
  if (countryCode) result.rows = result.rows.map(row => ({ ...row, phone: row.phone.startsWith('+') ? row.phone : combineImportPhone(row.phone, countryCode) }));
  return result;
}
