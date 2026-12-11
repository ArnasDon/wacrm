import { describe, expect, it } from 'vitest';
import writeXlsxFile from 'write-excel-file/node';
import { parseContactFile, MAX_CONTACT_FILE_BYTES } from './contact-file';
import { createContactTemplate } from './contact-template';
import { parseBroadcastContacts } from '../broadcast-csv';

function file(name: string, buffer: ArrayBuffer, size = buffer.byteLength) {
  return { name, size, arrayBuffer: async () => buffer, text: async () => new TextDecoder().decode(buffer) };
}

describe('contact spreadsheet files', () => {
  it('imports the real sample workbook without losing + or leading digits', async () => {
    const sample = await createContactTemplate();
    const result = await parseContactFile(file('sample.xlsx', sample.buffer), '91');
    expect(result.hasPhoneColumn).toBe(true);
    expect(result.rows).toHaveLength(2);
    expect(result.rows[0]).toMatchObject({ phone: '+919876543210', name: 'Example Contact', email: 'example@example.com', location: 'Mumbai', tagNames: ['Sample'] });
    expect(result.rows[1].email).toBeUndefined();
    expect(result.rows[1].phone).toBe('+919876543211');
    expect(parseBroadcastContacts(result)).toMatchObject({ ok: true, invalid: 0, duplicates: 0 });
  });

  it('applies the chosen upload country only to national numbers', async () => {
    const buffer = new TextEncoder().encode('phone,name\n9876543210,Asha\n+12025550123,Sam').buffer;
    const result = await parseContactFile(file('contacts.csv', buffer), '91');
    expect(result.rows.map(row => row.phone)).toEqual(['+919876543210', '+12025550123']);
  });

  it('supports numeric country codes and phone cells in XLSX', async () => {
    const bytes = await writeXlsxFile([
      ['country_code', 'phone', 'name', 'tags'],
      [91, 9876543210, 'Asha', 'VIP;Lead'],
    ]).toBuffer();
    const buffer = new Uint8Array(bytes).buffer;
    const result = await parseContactFile(file('contacts.XLSX', buffer));
    expect(result.rows[0]).toMatchObject({ phone: '+919876543210', name: 'Asha', tagNames: ['VIP', 'Lead'] });
  });

  it('preserves CSV support with separate country codes', async () => {
    const buffer = new TextEncoder().encode('country_code,phone\n+91,9876543210').buffer;
    expect((await parseContactFile(file('contacts.csv', buffer))).rows[0].phone).toBe('+919876543210');
  });

  it('rejects unsupported, oversized, corrupt, and excessive-row files', async () => {
    const empty = new ArrayBuffer(0);
    await expect(parseContactFile(file('contacts.xls', empty))).rejects.toMatchObject({ code: 'unsupportedFile' });
    await expect(parseContactFile(file('contacts.xlsx', empty, MAX_CONTACT_FILE_BYTES + 1))).rejects.toMatchObject({ code: 'fileTooLarge' });
    await expect(parseContactFile(file('contacts.xlsx', empty))).rejects.toMatchObject({ code: 'invalidWorkbook' });
    const csv = new TextEncoder().encode('phone\n' + Array(10001).fill('+919876543210').join('\n')).buffer;
    await expect(parseContactFile(file('contacts.csv', csv))).rejects.toMatchObject({ code: 'tooManyRows' });
  });
});
