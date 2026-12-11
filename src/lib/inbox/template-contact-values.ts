import type { Contact } from '@/types';
import type { TemplateSendValues } from '@/components/inbox/template-picker';

export const contactTemplateFields = ['name', 'phone', 'email', 'company'] as const;
export const contactFieldToken = (field: string) => `[[contact.${field}]]`;

export function resolveContactTemplateValues(values: TemplateSendValues, contact: Partial<Contact>): TemplateSendValues {
  const resolve = (value: string) => value.replace(/\[\[contact\.(name|phone|email|company)\]\]/g, (_, field: typeof contactTemplateFields[number]) => {
    const result = contact[field]?.trim();
    if (!result) throw new Error(`Missing contact ${field}`);
    return result;
  });
  return {
    body: values.body.map(resolve),
    ...(values.headerText !== undefined ? { headerText: resolve(values.headerText) } : {}),
    ...(values.buttonParams ? { buttonParams: Object.fromEntries(Object.entries(values.buttonParams).map(([index, value]) => [index, resolve(value)])) } : {}),
  };
}
