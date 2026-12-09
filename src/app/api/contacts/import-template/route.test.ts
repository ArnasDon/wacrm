import { describe, expect, it } from 'vitest';
import { GET } from './route';
import { parseContactFile } from '@/lib/contacts/contact-file';

describe('sample XLSX download', () => {
  it('downloads a valid sample without account permissions or credentials', async () => {
    const response = await GET();
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toContain('spreadsheetml.sheet');
    expect(response.headers.get('Content-Disposition')).toContain('bookizap-contact-import-sample.xlsx');
    const buffer = await response.arrayBuffer();
    const result = await parseContactFile({ name: 'sample.xlsx', size: buffer.byteLength, arrayBuffer: async () => buffer, text: async () => '' });
    expect(result.rows).toHaveLength(2);
  });
});
