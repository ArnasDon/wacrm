import { describe, expect, it } from 'vitest';
import {
  decodeCsvBytes,
  detectDelimiter,
  parseContactCsv,
  parseCsvRecords,
  parseTagCell,
} from './parse-contact-csv';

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
  it('parses optional tags column', () => {
    const csv = `phone,name,tags
+15551234567,Alice,"VIP, Lead"
+15559876543,Bob,Customer`;

    expect(parseContactCsv(csv)).toEqual({
      hasPhoneColumn: true,
      hasTagsColumn: true,
      hasCompanyColumn: false,
      headers: ['phone', 'name', 'tags'],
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
      headers: ['phone', 'name'],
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
});

// AG LABS: files as Brazilian teams actually export them.
describe('parseContactCsv with real-world exports', () => {
  it('reads an Excel pt-BR export: BOM, semicolons, Portuguese headers', () => {
    const csv =
      '\ufeffNome;Telefone;E-mail;Empresa;Etiquetas\r\n' +
      'João da Silva;(64) 99275-4255;joao@exemplo.com;Barbearia Central;Cliente, VIP\r\n' +
      'Maria Souza;64 3621-1234;;;\r\n';
    const result = parseContactCsv(csv);
    expect(result.hasPhoneColumn).toBe(true);
    expect(result.hasTagsColumn).toBe(true);
    expect(result.rows).toEqual([
      {
        phone: '(64) 99275-4255',
        name: 'João da Silva',
        email: 'joao@exemplo.com',
        company: 'Barbearia Central',
        tagNames: ['Cliente', 'VIP'],
      },
      { phone: '64 3621-1234', name: 'Maria Souza', email: undefined, company: undefined, tagNames: [] },
    ]);
  });

  it('reads a Google Contacts export', () => {
    const csv =
      'First Name,Middle Name,Last Name,E-mail 1 - Value,Phone 1 - Label,Phone 1 - Value,Organization Name,Labels\n' +
      'Ana,,Lima,ana@ex.com,Mobile,+55 11 98888-7777 ::: +55 11 3333-4444,ACME,* myContacts ::: Clientes\n';
    const [row] = parseContactCsv(csv).rows;
    expect(row).toEqual({
      phone: '+55 11 98888-7777',
      name: 'Ana Lima',
      email: 'ana@ex.com',
      company: 'ACME',
      tagNames: ['Clientes'],
    });
  });

  it('joins Nome and Sobrenome without repeating a surname already in the name', () => {
    const csv = 'Nome,Sobrenome,Celular\nJoão,Silva,64992754255\nMaria Souza,Souza,64992754256\n';
    expect(parseContactCsv(csv).rows.map((r) => r.name)).toEqual(['João Silva', 'Maria Souza']);
  });

  it('keeps a surname that appears only inside the given name', () => {
    const csv = 'Nome;Sobrenome;Telefone\nMariana;Ana;+5564998765432\nAna   de Lima;de Lima;+5564998765433';
    expect(parseContactCsv(csv).rows.map((row) => row.name)).toEqual(['Mariana Ana', 'Ana   de Lima']);
  });

  it('uses the next populated Google phone column for each row', () => {
    const csv =
      'First Name,Phone 1 - Label,Phone 1 - Value,Phone 2 - Label,Phone 2 - Value\n' +
      'Ana,Mobile,,Work,+55 64 99876-5432\n' +
      'Bia,Mobile,+55 11 98888-7777,Work,+55 64 98888-7777\n' +
      'Lia,Mobile,,Work,';
    expect(parseContactCsv(csv).rows.map((row) => row.phone)).toEqual([
      '+55 64 99876-5432', '+55 11 98888-7777', '',
    ]);
  });

  it('keeps apostrophes, commas and line breaks inside quoted cells', () => {
    const csv = 'telefone,nome,empresa\n+5564992754255,"D\'Ávila, Pedro","Loja ""Central""\nFilial 2"\n';
    expect(parseContactCsv(csv).rows[0]).toMatchObject({
      name: "D'Ávila, Pedro",
      company: 'Loja "Central"\nFilial 2',
    });
  });

  it('reports the headers it found when there is no phone column', () => {
    const result = parseContactCsv('Cliente;Cidade\nAna;Goiânia\n');
    expect(result.hasPhoneColumn).toBe(false);
    expect(result.headers).toEqual(['Cliente', 'Cidade']);
  });

  it('finds a phone column with a longer name and ignores its label column', () => {
    const csv = 'Nome,Tipo de telefone,Telefone comercial\nAna,Celular,64992754255\n';
    expect(parseContactCsv(csv).rows[0].phone).toBe('64992754255');
  });
});

describe('CSV helpers', () => {
  it('detects the separator outside quotes', () => {
    expect(detectDelimiter('nome;telefone\nA;1')).toBe(';');
    expect(detectDelimiter('"a;b",telefone\n')).toBe(',');
    expect(detectDelimiter('nome\ttelefone\n')).toBe('\t');
  });

  it('drops blank lines', () => {
    expect(parseCsvRecords('a,b\n\n,\n1,2\n')).toEqual([['a', 'b'], ['1', '2']]);
  });

  it('decodes Windows-1252 files from Excel', () => {
    const latin1 = new Uint8Array([0x4a, 0x6f, 0x73, 0xe9, 0x20, 0x41, 0x72, 0x61, 0xfa, 0x6a, 0x6f]);
    expect(decodeCsvBytes(latin1)).toBe('José Araújo');
    const utf8Bom = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode('João')]);
    expect(decodeCsvBytes(utf8Bom)).toBe('João');
  });

  it('skips Google system labels', () => {
    expect(parseTagCell('* myContacts ::: * starred ::: VIP')).toEqual(['VIP']);
  });
});

