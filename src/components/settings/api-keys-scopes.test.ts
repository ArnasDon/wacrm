// 2C: cada permiso que se puede dar a una clave tiene su descripción en los
// tres idiomas, también `broadcasts:read`.
import { describe, expect, it } from 'vitest';
import en from '../../../messages/en.json';
import es from '../../../messages/es.json';
import ko from '../../../messages/ko.json';
import { API_SCOPES } from '@/lib/api-keys/scopes';

type Catalogue = { Settings: { apiKeys: { scopeDescriptions: Record<string, string> } } };

describe.each([['es', es], ['en', en], ['ko', ko]] as const)('%s', (_id, messages) => {
  const described = (messages as unknown as Catalogue).Settings.apiKeys.scopeDescriptions;

  it('describe todos los permisos de una clave', () => {
    expect(API_SCOPES.filter((scope) => !described[scope.replace(':', '_')]?.trim())).toEqual([]);
  });
});
