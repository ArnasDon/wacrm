import type { Row } from 'write-excel-file/node';

export async function createContactTemplate(countryCode = '91'): Promise<Uint8Array<ArrayBuffer>> {
  const { default: writeXlsxFile } = await import('write-excel-file/node');
  const rows = [
    ['name', 'phone', 'email', 'location', 'tags'],
    ['Example Contact', countryCode === '1' ? '2025550123' : countryCode === '44' ? '7700900123' : '9876543210', 'example@example.com', 'Mumbai', 'Sample'],
    ['Example Contact 2', countryCode === '1' ? '2025550124' : countryCode === '44' ? '7700900124' : '9876543211', '', '', 'Sample'],
  ];
  const data: Row[] = rows.map((row, index) => row.map(value => ({
    value,
    type: String,
    format: '@',
    ...(index === 0 ? { fontWeight: 'bold' as const, textColor: '#FFFFFF', backgroundColor: '#2563EB' } : {}),
  })));
  const instructions: Row[] = [
    ['Replace the example contacts before importing.'],
    ['Enter national phone numbers only, without + or the country calling code. Replace all sample numbers.'],
    [`Select country calling code +${countryCode} in the website upload container before importing this sheet. India (+91) is the default.`],
    ['Keep phone cells formatted as Text. Do not use formulas.'],
    ['Column order: name, phone, email, location, tags. Only phone is required; email is optional. Separate tags with semicolons.'],
    ['Only the first worksheet is imported. Limit: 5 MB and 10,000 contacts.'],
  ];
  const result = writeXlsxFile([
    { sheet: 'Contacts', data, stickyRowsCount: 1, columns: rows[0].map((_, index) => ({ width: index === 2 ? 30 : 24 })) },
    { sheet: 'Instructions', data: instructions, columns: [{ width: 110 }] },
  ]);
  return new Uint8Array(await result.toBuffer());
}
