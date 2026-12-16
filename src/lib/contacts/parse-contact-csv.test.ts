import { describe, expect, it } from 'vitest';
import { parseContactCsv, parseTagCell } from './parse-contact-csv';

describe('parseTagCell', () => {
  it('splits comma-separated tags and trims whitespace', () => {
    expect(parseTagCell(' VIP , Lead ,  ')).toEqual(['VIP', 'Lead']);
  });

  it('splits semicolon-separated tags', () => {
    expect(parseTagCell('VIP; Lead; Customer')).toEqual([
      'VIP',
      'Lead',
      'Customer',
    ]);
  });

  it('de-dupes case-insensitively', () => {
    expect(parseTagCell('vip, VIP, Lead')).toEqual(['vip', 'Lead']);
  });

  it('returns empty for blank values', () => {
    expect(parseTagCell('')).toEqual([]);
    expect(parseTagCell(undefined)).toEqual([]);
  });
});

describe('parseContactCsv', () => {
  it('imports name-first rows with location and optional email', () => {
    const result = parseContactCsv('name,phone,email,location,tags\nAsha,9876543210,,Mumbai,VIP');
    expect(result.rows[0]).toMatchObject({ name: 'Asha', phone: '9876543210', location: 'Mumbai', tagNames: ['VIP'] });
    expect(result.rows[0].email).toBeUndefined();
  });
  it('combines separate country-code and phone columns', () => {
    const result = parseContactCsv('country_code,phone,name\n+91,9876543210,Asha\n1,2025550123,Sam');
    expect(result.rows.map(row => row.phone)).toEqual(['+919876543210', '+12025550123']);
  });

  it('accepts spaced column names and does not add a country code twice', () => {
    const result = parseContactCsv('Country Code,Phone Number\n91,+919876543210');
    expect(result.hasPhoneColumn).toBe(true);
    expect(result.rows[0].phone).toBe('+919876543210');
  });

  it('rejects conflicting or malformed country codes rather than guessing', () => {
    const result = parseContactCsv('country_code,phone\n91,+12025550123\nIndia,9876543210');
    expect(result.rows.map(row => row.phone)).toEqual(['', '']);
  });

  it('keeps the explicit international requirement when no country column is supplied', () => {
    expect(parseContactCsv('phone\n9876543210').rows[0].phone).toBe('9876543210');
  });

  it('parses optional tags column', () => {
    const csv = `phone,name,tags
+15551234567,Alice,"VIP, Lead"
+15559876543,Bob,Customer`;

    expect(parseContactCsv(csv)).toEqual({
      hasPhoneColumn: true,
      hasTagsColumn: true,
      hasCompanyColumn: false,
      rows: [
        {
          phone: '+15551234567',
          name: 'Alice',
          email: undefined,
          company: undefined,
          tagNames: ['VIP', 'Lead'],
        },
        {
          phone: '+15559876543',
          name: 'Bob',
          email: undefined,
          company: undefined,
          tagNames: ['Customer'],
        },
      ],
    });
  });

  it('keeps a row with an empty phone cell instead of dropping it silently', () => {
    const csv = `phone,name
+15551234567,Alice
,Bob`;

    const { rows } = parseContactCsv(csv);
    expect(rows).toHaveLength(2);
    expect(rows[1]).toEqual({
      phone: '',
      name: 'Bob',
      email: undefined,
      company: undefined,
      tagNames: [],
    });
  });

  it('returns empty tagNames when tags column is absent', () => {
    const csv = `phone,name
+15551234567,Alice`;

    expect(parseContactCsv(csv)).toEqual({
      hasPhoneColumn: true,
      hasTagsColumn: false,
      hasCompanyColumn: false,
      rows: [
        {
          phone: '+15551234567',
          name: 'Alice',
          email: undefined,
          company: undefined,
          tagNames: [],
        },
      ],
    });
  });

  it('reads Excel exports: byte-order mark, semicolons and tabs', () => {
    const expected = {
      hasPhoneColumn: true,
      hasTagsColumn: true,
      hasCompanyColumn: false,
      rows: [
        { phone: '+5511999990000', name: 'Ana', email: undefined, company: undefined, tagNames: ['VIP', 'Lead'] },
      ],
    };
    expect(parseContactCsv('\uFEFFphone;name;tags\r\n+5511999990000;Ana;"VIP, Lead"')).toEqual(expected);
    expect(parseContactCsv('phone\tname\ttags\n+5511999990000\tAna\tVIP; Lead')).toEqual(expected);
    expect(parseContactCsv('\uFEFFphone,name,tags\n+5511999990000,Ana,"VIP, Lead"')).toEqual(expected);
  });
});
