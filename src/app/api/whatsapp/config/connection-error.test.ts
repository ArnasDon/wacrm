import { describe, expect, it } from 'vitest';

import en from '../../../../../messages/en.json';
import es from '../../../../../messages/es.json';
import ko from '../../../../../messages/ko.json';

import { CONNECTION_ERRORS, metaConnectionError } from './connection-error';

describe('metaConnectionError', () => {
  it.each([
    ['Error validating access token: Session has expired on Tuesday.', 'meta_token'],
    ['Invalid OAuth access token - Cannot parse access token', 'meta_token'],
    ['Meta API error: 401', 'meta_token'],
    [
      "Unsupported get request. Object with ID '123' does not exist, cannot be loaded due to missing permissions",
      'meta_number',
    ],
    ['Meta API error: 404', 'meta_number'],
    ['Meta API error: 503', 'meta_unreachable'],
    ['(#4) Application request limit reached', 'meta_other'],
  ])('%s → %s', (message, code) => {
    expect(metaConnectionError(new Error(message))).toBe(code);
  });

  it('reconoce el token rechazado por su código, diga lo que diga el texto', () => {
    const rejected = Object.assign(new Error('The user has not authorized application 1'), { code: 190 });
    expect(metaConnectionError(rejected)).toBe('meta_token');
    const limited = Object.assign(new Error('(#4) Application request limit reached'), { code: 4 });
    expect(metaConnectionError(limited)).toBe('meta_other');
  });

  it('sin respuesta de Meta no culpa a las credenciales', () => {
    const late = Object.assign(new Error('Meta did not answer within 8 seconds.'), { name: 'MetaTimeoutError' });
    expect(metaConnectionError(late)).toBe('meta_unreachable');
    expect(metaConnectionError(new TypeError('fetch failed'))).toBe('meta_unreachable');
    expect(metaConnectionError(new DOMException('timed out', 'TimeoutError'))).toBe('meta_unreachable');
  });
});

it.each(Object.entries({ es, en, ko }))('%s explica cada causa con un texto distinto', (_locale, messages) => {
  const { errors } = messages.Settings.whatsapp;
  expect(Object.keys(errors).sort()).toEqual([...CONNECTION_ERRORS, 'registration', 'network'].sort());
  expect(new Set(Object.values(errors)).size).toBe(Object.keys(errors).length);
});
