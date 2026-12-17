// 3A: el estado de una plantilla se lee en el idioma de la pantalla, no la
// etiqueta fija en inglés de `templateStatusConfig`.
import { describe, expect, it } from 'vitest';
import en from '../../../messages/en.json';
import es from '../../../messages/es.json';
import ko from '../../../messages/ko.json';
import { templateStatusConfig } from '@/lib/template-status';

type Catalogue = { Settings: { templates: { status: Record<string, string>; categories: Record<string, string> } } };

describe.each([['es', es], ['en', en], ['ko', ko]] as const)('%s', (_id, messages) => {
  const { status, categories } = (messages as unknown as Catalogue).Settings.templates;

  it('nombra cada estado de plantilla', () => {
    expect(Object.keys(templateStatusConfig).filter((key) => !status[key]?.trim())).toEqual([]);
  });

  it('nombra cada categoría', () => {
    expect(['Marketing', 'Utility', 'Authentication'].filter((key) => !categories[key]?.trim())).toEqual([]);
  });
});

it('el español no deja el estado en inglés', () => {
  const { status } = (es as unknown as Catalogue).Settings.templates;
  for (const [key, display] of Object.entries(templateStatusConfig)) {
    if (key !== 'DRAFT' || display.label !== status[key]) expect(status[key]).not.toBe(display.label);
  }
});
