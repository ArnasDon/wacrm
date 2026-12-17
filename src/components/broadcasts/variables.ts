import type { Contact } from '@/types';

/**
 * Variable mapping — each template placeholder (by key, usually "1",
 * "2", …) is resolved when the campaign is created. `field` maps to a
 * built-in contact field (name/phone/email/company); `custom_field` maps to
 * a contact_custom_values.value row keyed by the custom_fields.id stored in
 * `value`.
 */
export type VariableMapping =
  | { type: 'static'; value: string }
  | { type: 'field'; value: string }
  | { type: 'custom_field'; value: string };

const FIELDS = ['name', 'phone', 'email', 'company'] as const;

export type VariableContact = Pick<Contact, (typeof FIELDS)[number]>;

/** Values of the placeholders for one person, in order. */
export function resolveVariables(
  variables: Record<string, VariableMapping>,
  contact: VariableContact,
  customValues?: Map<string, string>,
): string[] {
  // Keys are typically "1","2",... — numeric-aware sort keeps
  // {{1}} before {{10}}.
  const keys = Object.keys(variables).sort((a, b) => {
    const an = Number(a);
    const bn = Number(b);
    if (Number.isFinite(an) && Number.isFinite(bn)) return an - bn;
    return a.localeCompare(b);
  });

  return keys.map((key) => {
    const { type, value } = variables[key];
    if (type === 'static') return value;
    if (type === 'custom_field') return customValues?.get(value) ?? '';
    const field = FIELDS.find((name) => name === value);
    return (field && contact[field]) || '';
  });
}
