import { describe, expect, it } from 'vitest';
import en from '../../../messages/en.json';
import es from '../../../messages/es.json';
import ko from '../../../messages/ko.json';
import { decodeCsv, parseContactCsv, parseTagCell } from './parse-contact-csv';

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
  it('unescapes doubled quotes inside a quoted field (RFC 4180)', () => {
    const csv = `phone,name
+15551234567,"Jane ""CEO"" Doe"`;

    expect(parseContactCsv(csv).rows).toEqual([
      { line: 2, phone: '+15551234567', name: 'Jane "CEO" Doe', tagNames: [] },
    ]);
  });

  it('parses optional tags column', () => {
    const csv = `phone,name,tags
+15551234567,Alice,"VIP, Lead"
+15559876543,Bob,Customer`;

    expect(parseContactCsv(csv)).toEqual({
      hasPhoneColumn: true,
      hasTagsColumn: true,
      hasCompanyColumn: false,
      rejected: [],
      rows: [
        { line: 2, phone: '+15551234567', name: 'Alice', tagNames: ['VIP', 'Lead'] },
        { line: 3, phone: '+15559876543', name: 'Bob', tagNames: ['Customer'] },
      ],
    });
  });

  it('returns empty tagNames when tags column is absent', () => {
    const parsed = parseContactCsv('phone,name\n+15551234567,Alice');
    expect(parsed.hasTagsColumn).toBe(false);
    expect(parsed.rows[0].tagNames).toEqual([]);
  });
});

describe('encabezados e idiomas (UX-002)', () => {
  const full = (headers: string[], separator = ',') =>
    parseContactCsv(`${headers.join(separator)}\n${['+51 987 654 321', 'Ana', 'ana@ejemplo.com', 'Acme', 'VIP'].join(separator)}`);
  const expected = [{ line: 2, phone: '+51 987 654 321', name: 'Ana', email: 'ana@ejemplo.com', company: 'Acme', tagNames: ['VIP'] }];

  it.each([['es', es], ['en', en], ['ko', ko]])('importa los encabezados que muestra el diálogo en %s', (_locale, messages) => {
    const { desc, columns } = messages.Contacts.importModal;
    const shown = [...desc.matchAll(/<\w+Code>(.*?)<\/\w+Code>/g)].map((match) => match[1]);
    expect(shown).toHaveLength(5);
    expect(full(shown).rows).toEqual(expected);
    // Los del archivo de ejemplo.
    expect(full([columns.phone, columns.name, columns.email, columns.company, columns.tags]).rows).toEqual(expected);
  });

  it('no distingue tildes ni mayúsculas', () => {
    expect(full(['TELEFONO', ' Nombre ', 'Correo electrónico', 'Empresa', 'ETIQUETAS']).rows).toEqual(expected);
  });

  it.each([';', '\t'])('detecta el separador «%s»', (separator) => {
    expect(full(['teléfono', 'nombre', 'correo', 'empresa', 'etiquetas'], separator).rows).toEqual(expected);
  });

  it('lee un archivo de Excel en Windows-1252 y otro en UTF-8 con BOM', () => {
    const latin1 = Uint8Array.from('teléfono;nombre\r\n+51987654321;Muñoz\r\n', (char) => char.charCodeAt(0));
    expect(parseContactCsv(decodeCsv(latin1.buffer)).rows).toMatchObject([{ name: 'Muñoz' }]);
    const utf8 = new TextEncoder().encode('﻿teléfono,nombre\n+51987654321,Muñoz');
    expect(parseContactCsv(decodeCsv(utf8.buffer as ArrayBuffer)).rows).toMatchObject([{ name: 'Muñoz' }]);
  });

  it('distingue un archivo sin columna de teléfono', () => {
    expect(parseContactCsv('nombre,correo\nAna,ana@ejemplo.com').hasPhoneColumn).toBe(false);
  });

  it.each(['Teléfono móvil', 'Número', 'Número de WhatsApp', 'Mobile phone'])('reconoce «%s» como la del teléfono', (header) => {
    expect(parseContactCsv(`Nombre;${header}\nAna;+51987654321`).rows).toMatchObject([{ name: 'Ana', phone: '+51987654321' }]);
  });

  it('«Número» no gana a la columna que sí dice teléfono', () => {
    expect(parseContactCsv('Número,Teléfono\n12345678,+51987654321').rows).toMatchObject([{ phone: '+51987654321' }]);
  });

  it('un teléfono guardado como decimal no se importa con un dígito de más', () => {
    expect(parseContactCsv('phone\n51964894624.0').rejected).toEqual([{ line: 2, reason: 'invalidPhone', value: '51964894624.0' }]);
    expect(parseContactCsv('phone\n+1 555.123.4567').rows).toHaveLength(1);
  });
});

describe('resumen por fila (UX-002)', () => {
  it('cada fila se importa o se rechaza con su motivo y su número', () => {
    const csv = [
      'teléfono,nombre,correo',
      '+51987654321,Ana,ana@ejemplo.com',
      ',Sin número,x@ejemplo.com',
      'abc,Letras,',
      '',
      '12345,Corto,',
      '+51987654322,Correo malo,no-es-correo',
    ].join('\n');
    const { rows, rejected } = parseContactCsv(csv);
    expect(rows).toEqual([
      { line: 2, phone: '+51987654321', name: 'Ana', email: 'ana@ejemplo.com', tagNames: [] },
      { line: 7, phone: '+51987654322', name: 'Correo malo', tagNames: [], discardedEmail: 'no-es-correo' },
    ]);
    expect(rejected).toEqual([
      { line: 3, reason: 'missingPhone', value: 'Sin número' },
      { line: 4, reason: 'invalidPhone', value: 'abc' },
      { line: 6, reason: 'invalidPhone', value: '12345' },
    ]);
  });

  it('una celda con saltos de línea o una comilla suelta no rompe las demás', () => {
    const { rows } = parseContactCsv('phone,name,company\n+51987654321,"Ana\nMaría",Acme\n+51987654322,Tubo 5",Beta');
    expect(rows).toMatchObject([{ name: 'Ana\nMaría', company: 'Acme' }, { name: 'Tubo 5"', company: 'Beta' }]);
  });
});
