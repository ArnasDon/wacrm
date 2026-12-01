import { describe, expect, it } from 'vitest';
import { evolutionCopyFor, lookupCopy } from './aglabs-evolution-copy';

describe('evolution copy', () => {
  it('finds nested keys and ignores missing ones', () => {
    const tree = evolutionCopyFor('pt', 'Broadcasts.wizard')!;
    expect(lookupCopy(tree, 'chooseTemplate.subtitle')).toMatch(/modelo/);
    expect(lookupCopy(tree, 'chooseTemplate')).toBeUndefined();
    expect(lookupCopy(tree, 'nope.deep')).toBeUndefined();
  });

  it('falls back to English and has the same keys in both', () => {
    const keys = (locale: string) =>
      ['Settings.templates', 'Inbox.templatePicker', 'Dashboard.overview.setup'].map((ns) =>
        JSON.stringify(Object.keys(evolutionCopyFor(locale, ns)!).sort())
      );
    expect(keys('pt')).toEqual(keys('en'));
    expect(evolutionCopyFor('ko', 'Settings.templates')).toEqual(evolutionCopyFor('en', 'Settings.templates'));
  });

  it('never mentions Meta in Portuguese', () => {
    expect(JSON.stringify(evolutionCopyFor('pt', 'Settings.templates'))).not.toMatch(/Meta/);
  });
});
