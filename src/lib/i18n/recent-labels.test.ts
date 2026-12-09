import { describe, expect, it } from 'vitest';
import en from '../../../messages/en.json';
import es from '../../../messages/es.json';
import pt from '../../../messages/pt.json';
import ko from '../../../messages/ko.json';

describe('audience preview and provider connection translations', () => {
  it.each(Object.entries({ en, es, pt, ko }))('preserves readable labels and count placeholders in %s', (_locale, catalog) => {
    expect(Object.keys(catalog.AudiencePreview).sort()).toEqual(Object.keys(en.AudiencePreview).sort());
    expect(Object.keys(catalog.ContactFiles).sort()).toEqual(Object.keys(en.ContactFiles).sort());
    const labels = [...Object.values(catalog.AudiencePreview), ...Object.values(catalog.ContactFiles), catalog.Settings.aiConfig.providerConnectionHint, catalog.Settings.aiConfig.azureHint, catalog.Settings.aiConfig.bedrockHint];
    expect(labels.every((label) => label.length > 0)).toBe(true);
    expect(labels.join('')).not.toMatch(/\?|\uFFFD/);
    expect(catalog.AudiencePreview.selected).toContain('{count}');
    expect(catalog.AudiencePreview.selected).toContain('{total}');
  });

  it('retains accented and Korean text instead of encoding replacement characters', () => {
    expect(es.AudiencePreview.title).toContain('p\u00fablico');
    expect(pt.AudiencePreview.title).toContain('p\u00fablico');
    expect(ko.AudiencePreview.title).toMatch(/\p{Script=Hangul}/u);
  });
});
