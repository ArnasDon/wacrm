import type { Row } from 'write-excel-file/node';

export async function createContactTemplate(): Promise<Uint8Array<ArrayBuffer>> {
  const { default: writeXlsxFile } = await import('write-excel-file/node');
  const rows = [
    ['country_code', 'phone', 'name', 'email', 'company', 'tags'],
    ['+91', '9876543210', 'Example Contact', 'example@example.com', 'Example Company', 'Sample'],
    ['+1', '2025550123', 'Example US Contact', '', '', 'Sample'],
  ];
  const data: Row[] = rows.map((row, index) => row.map(value => ({
    value,
    type: String,
    format: '@',
    ...(index === 0 ? { fontWeight: 'bold' as const, textColor: '#FFFFFF', backgroundColor: '#2563EB' } : {}),
  })));
  const instructions: Row[] = [
    ['Replace the example contacts before importing.'],
    ['Enter country_code separately (for example +91 or 91) and the national number in phone.'],
    ['Alternatively leave country_code blank and use a full international phone number beginning with +.'],
    ['Keep phone and country_code cells formatted as Text. Do not use formulas.'],
    ['Optional columns: name, email, company, tags. Separate tags with semicolons.'],
    ['Only the first worksheet is imported. Limit: 5 MB and 10,000 contacts.'],
  ];
  const result = writeXlsxFile([
    { sheet: 'Contacts', data, stickyRowsCount: 1, columns: rows[0].map((_, index) => ({ width: index === 3 ? 30 : 24 })) },
    { sheet: 'Instructions', data: instructions, columns: [{ width: 110 }] },
  ]);
  return new Uint8Array(await result.toBuffer());
}
