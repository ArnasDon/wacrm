import { describe, expect, it } from 'vitest';
import { GET } from './route';
import { parseContactFile } from '@/lib/contacts/contact-file';
import readXlsxFile from 'read-excel-file/node';

describe('sample XLSX download', () => {
  it('downloads a valid sample without account permissions or credentials', async () => {
    const response = await GET();
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toContain('spreadsheetml.sheet');
    expect(response.headers.get('Content-Disposition')).toContain('bookizap-contact-import-sample.xlsx');
    const buffer = await response.arrayBuffer();
    const sheets = await readXlsxFile(Buffer.from(buffer));
    const rows = sheets[0].data;
    expect(rows[0]).toEqual(['name', 'phone', 'email', 'location', 'tags']);
    expect(rows[1][1]).toBe('9876543210');
    expect(rows[2][1]).toBe('9876543211');
    const result = await parseContactFile({ name: 'sample.xlsx', size: buffer.byteLength, arrayBuffer: async () => buffer, text: async () => '' });
    expect(result.rows).toHaveLength(2);
  });
  it('downloads national numbers for the selected country', async () => {
    const response = await GET(new Request('http://localhost/api/contacts/import-template?countryCode=1'));
    const buffer = await response.arrayBuffer();
    const sheets = await readXlsxFile(Buffer.from(buffer));
    expect(sheets[0].data[1][1]).toBe('2025550123');
    const result = await parseContactFile({ name: 'sample.xlsx', size: buffer.byteLength, arrayBuffer: async () => buffer, text: async () => '' }, '1');
    expect(result.rows[0].phone).toBe('+12025550123');
    expect((await GET(new Request('http://localhost/api/contacts/import-template?countryCode=invalid'))).status).toBe(400);
  });
});
