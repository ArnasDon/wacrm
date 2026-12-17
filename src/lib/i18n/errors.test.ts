import { describe, expect, it } from 'vitest';
import en from '../../../messages/en.json';
import es from '../../../messages/es.json';
import ko from '../../../messages/ko.json';
import { authErrorKey, dbErrorKey, fetchErrorKey, routeErrorKey, statusErrorKey, type ErrorKey } from './errors';

describe('statusErrorKey', () => {
  it.each([
    [undefined, 'network'], [401, 'unauthorized'], [403, 'forbidden'], [404, 'notFound'],
    [409, 'conflict'], [429, 'tooMany'], [400, 'invalid'], [422, 'invalid'], [500, 'server'], [503, 'server'],
  ] as const)('%s → %s', (status, key) => {
    expect(statusErrorKey(status)).toBe(key);
  });

  it('sin respuesta es la red', () => {
    expect(fetchErrorKey(null)).toBe('network');
    expect(fetchErrorKey({ status: 403 })).toBe('forbidden');
  });
});

describe('routeErrorKey', () => {
  it('el código dice más que el estado', () => {
    expect(routeErrorKey(400, 'invalid_key')).toEqual({ ai: 'invalid_key' });
    expect(routeErrorKey(400, 'personal_data')).toEqual({ key: 'personalData' });
  });
  it('un código desconocido se queda en el estado', () => {
    expect(routeErrorKey(409, 'x')).toEqual({ key: 'conflict' });
    expect(routeErrorKey(429)).toEqual({ key: 'tooMany' });
  });
});

describe('authErrorKey', () => {
  it('traduce por código aunque el texto cambie', () => {
    expect(authErrorKey({ code: 'invalid_credentials', message: 'Invalid login credentials' })).toBe('invalidCredentials');
    expect(authErrorKey({ code: 'weak_password', message: 'whatever' })).toBe('weakPassword');
  });

  it('reconoce el texto de versiones que no mandan código', () => {
    expect(authErrorKey({ message: 'Invalid login credentials' })).toBe('invalidCredentials');
    expect(authErrorKey({ message: 'Email not confirmed' })).toBe('emailNotConfirmed');
    expect(authErrorKey({ message: 'New password should be different from the old password.' })).toBe('samePassword');
  });

  it('sin respuesta del proveedor es la red', () => {
    expect(authErrorKey({ name: 'AuthRetryableFetchError', message: 'Failed to fetch', status: 0 })).toBe('network');
  });

  it('un error desconocido no filtra su texto', () => {
    expect(authErrorKey({ message: 'new row violates row-level security policy for table "x"' })).toBe('unknown');
    expect(authErrorKey({ message: 'x', status: 500 })).toBe('server');
    expect(authErrorKey(null)).toBe('unknown');
  });
});

describe('dbErrorKey', () => {
  it('traduce el código de Postgres, no su texto', () => {
    expect(dbErrorKey({ code: '42501' })).toBe('forbidden');
    expect(dbErrorKey({ code: '23505' })).toBe('conflict');
    expect(dbErrorKey({ code: '23514' })).toBe('invalid');
    expect(dbErrorKey({ statusCode: '413' })).toBe('invalid');
    expect(dbErrorKey({ code: 'XX000' })).toBe('unknown');
    expect(dbErrorKey(null)).toBe('unknown');
  });
});

describe('textos de Ui.errors', () => {
  const keys: ErrorKey[] = [
    'network', 'unauthorized', 'forbidden', 'notFound', 'invalid', 'conflict', 'tooMany', 'server', 'unknown',
    'invalidCredentials', 'emailNotConfirmed', 'userExists', 'weakPassword', 'samePassword', 'linkExpired',
    'codeInvalid', 'signupClosed', 'reauthRequired', 'personalData', 'keyUnreadable', 'handoffRequired', 'emptyResponse', 'noMessages',
  ];

  it.each([['es', es], ['en', en], ['ko', ko]] as const)('%s los tiene todos', (_id, messages) => {
    const errors = (messages as unknown as { Ui: { errors: Record<string, string> } }).Ui.errors;
    expect(keys.filter((key) => !errors[key]?.trim())).toEqual([]);
  });
});
