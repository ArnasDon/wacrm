import type { SupabaseClient } from '@supabase/supabase-js';

import type { VariableContact } from './variables';

export type CustomFieldOperator = 'is' | 'is_not' | 'contains';

export interface CustomFieldFilter {
  fieldId: string;
  operator: CustomFieldOperator;
  value: string;
}

export interface AudienceConfig {
  type: 'all' | 'tags' | 'custom_field';
  tagIds?: string[];
  customField?: CustomFieldFilter;
  /** Contacts carrying any of these tags are subtracted from the result. */
  excludeTagIds?: string[];
}

/** contactId → (customFieldId → value). */
export type CustomValueIndex = Map<string, Map<string, string>>;

/** The audience is no longer the one the user confirmed. */
export class AudienceChangedError extends Error {
  constructor() {
    super('The audience changed after it was confirmed.');
    this.name = 'AudienceChangedError';
  }
}

const NIL_UUID = '00000000-0000-0000-0000-000000000000';

interface Page<T> {
  data: T[] | null;
  error: { message: string } | null;
}

/**
 * Reads every row, walking by `id`. PostgREST truncates at `max_rows`
 * without an error, so only an empty page means the end. Any failure
 * throws: a partial audience must never look like a complete one.
 *
 * Queries here filter by tag or field, never by a list of contacts:
 * `.in()` travels in the URL and gateways reject it after ~200 UUIDs.
 */
async function readAll<T extends { id: string }>(
  label: string,
  fetchPage: (afterId: string) => PromiseLike<Page<T>>,
): Promise<T[]> {
  const rows: T[] = [];
  let afterId = NIL_UUID;
  for (;;) {
    const { data, error } = await fetchPage(afterId);
    if (error) throw new Error(`Failed to read ${label}: ${error.message}`);
    if (!data || data.length === 0) return rows;
    rows.push(...data);
    afterId = data[data.length - 1].id;
  }
}

async function readTaggedContactIds(
  db: SupabaseClient,
  tagIds: readonly string[],
): Promise<Set<string>> {
  const ids = new Set<string>();
  for (const tagId of tagIds) {
    const rows = await readAll<{ id: string; contact_id: string }>(
      'contact tags',
      (afterId) =>
        db
          .from('contact_tags')
          .select('id, contact_id')
          .eq('tag_id', tagId)
          .gt('id', afterId)
          .order('id'),
    );
    for (const row of rows) ids.add(row.contact_id);
  }
  return ids;
}

async function readCustomFieldContactIds(
  db: SupabaseClient,
  { fieldId, operator, value }: CustomFieldFilter,
): Promise<Set<string>> {
  const rows = await readAll<{ id: string; contact_id: string }>(
    'custom field matches',
    (afterId) => {
      const query = db
        .from('contact_custom_values')
        .select('id, contact_id')
        .eq('custom_field_id', fieldId)
        .gt('id', afterId)
        .order('id');
      if (operator === 'is') return query.eq('value', value);
      if (operator === 'is_not') return query.neq('value', value);
      return query.ilike('value', `%${value}%`);
    },
  );
  return new Set(rows.map((row) => row.contact_id));
}

async function readAllContactIds(db: SupabaseClient): Promise<Set<string>> {
  const rows = await readAll<{ id: string }>('contacts', (afterId) =>
    db.from('contacts').select('id').gt('id', afterId).order('id'),
  );
  return new Set(rows.map((row) => row.id));
}

/** WhatsApp can hide the number: those contacts cannot get a broadcast. */
async function readPhonelessContactIds(db: SupabaseClient): Promise<string[]> {
  const rows = await readAll<{ id: string }>('contacts without a phone', (afterId) =>
    db.from('contacts').select('id').eq('phone', '').gt('id', afterId).order('id'),
  );
  return rows.map((row) => row.id);
}

/** Those who asked not to get campaigns. The server checks it again on sending. */
async function readOptedOutContactIds(db: SupabaseClient): Promise<string[]> {
  const rows = await readAll<{ id: string }>('campaign opt-outs', (afterId) =>
    db.rpc('broadcast_opted_out_contacts').gt('id', afterId).order('id'),
  );
  return rows.map((row) => row.id);
}

/** False while the user still has to pick a tag, a field or a value. */
export function isAudienceComplete(audience: AudienceConfig): boolean {
  if (audience.type === 'all') return true;
  if (audience.type === 'tags') return Boolean(audience.tagIds?.length);
  return Boolean(audience.customField?.fieldId && audience.customField.value);
}

/**
 * The contacts a broadcast reaches. The estimate, the confirmation and
 * the send all call this, so the three can never disagree.
 */
export async function resolveAudience(
  db: SupabaseClient,
  audience: AudienceConfig,
): Promise<string[]> {
  if (!isAudienceComplete(audience)) return [];

  const ids =
    audience.type === 'all'
      ? await readAllContactIds(db)
      : audience.type === 'tags'
        ? await readTaggedContactIds(db, audience.tagIds!)
        : await readCustomFieldContactIds(db, audience.customField!);
  const excluded = await readTaggedContactIds(db, audience.excludeTagIds ?? []);
  for (const id of await readPhonelessContactIds(db)) excluded.add(id);
  for (const id of await readOptedOutContactIds(db)) excluded.add(id);
  return [...ids].filter((id) => !excluded.has(id));
}

/** Built-in fields of every contact, for the placeholders that use them. */
export async function fetchVariableContacts(
  db: SupabaseClient,
): Promise<Map<string, VariableContact>> {
  const rows = await readAll<{ id: string } & VariableContact>('contact fields', (afterId) =>
    db
      .from('contacts')
      .select('id, name, phone, email, company')
      .gt('id', afterId)
      .order('id'),
  );
  return new Map(rows.map((row) => [row.id, row]));
}

/** Values of the fields a broadcast uses, without an N+1 in the send loop. */
export async function fetchCustomValueIndex(
  db: SupabaseClient,
  fieldIds: readonly string[],
): Promise<CustomValueIndex> {
  const index: CustomValueIndex = new Map();
  for (const fieldId of new Set(fieldIds)) {
    const rows = await readAll<{
      id: string;
      contact_id: string;
      value: string | null;
    }>('custom field values', (afterId) =>
      db
        .from('contact_custom_values')
        .select('id, contact_id, value')
        .eq('custom_field_id', fieldId)
        .gt('id', afterId)
        .order('id'),
    );
    for (const row of rows) {
      const bucket = index.get(row.contact_id) ?? new Map<string, string>();
      bucket.set(fieldId, row.value ?? '');
      index.set(row.contact_id, bucket);
    }
  }
  return index;
}
