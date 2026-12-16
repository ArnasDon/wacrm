import { describe, expect, it } from 'vitest';
import { resolveContactTemplateValues } from './template-contact-values';

describe('per-contact template values', () => {
  it('resolves each recipient independently and preserves static values', () => {
    const values = { body: ['[[contact.name]]', 'Welcome'], headerText: 'Hi [[contact.name]]', buttonParams: { 0: '[[contact.phone]]' } };
    expect(resolveContactTemplateValues(values, { name: 'Asha', phone: '123' })).toEqual({ body: ['Asha', 'Welcome'], headerText: 'Hi Asha', buttonParams: { 0: '123' } });
    expect(resolveContactTemplateValues(values, { name: 'Sam', phone: '456' }).body).toEqual(['Sam', 'Welcome']);
    expect(values.body[0]).toBe('[[contact.name]]');
  });
  it('rejects missing mapped fields rather than sending blank values', () => {
    expect(() => resolveContactTemplateValues({ body: ['[[contact.name]]'] }, { name: ' ' })).toThrow('Missing contact name');
  });
});
