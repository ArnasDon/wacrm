import type { SupabaseClient } from '@supabase/supabase-js';

import type { MessageTemplate } from '@/types';
import { isMessageTemplate } from './template-row-guard';

/** The stored template cannot be used to build a message. */
export class TemplateMalformedError extends Error {
  constructor() {
    super(
      'Template row is malformed locally — run "Sync from Meta" in Settings to repair it before sending.'
    );
    this.name = 'TemplateMalformedError';
  }
}

/**
 * The account's copy of a template. Media headers and buttons with a variable
 * only reach the customer when it is passed to the send. Null when the account
 * has not synced it; throws when it could not be read.
 */
export async function loadTemplateRow(
  db: SupabaseClient,
  accountId: string,
  name: string,
  language?: string | null
): Promise<MessageTemplate | null> {
  const { data, error } = await db
    .from('message_templates')
    .select('*')
    .eq('account_id', accountId)
    .eq('name', name)
    .eq('language', language || 'en_US')
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  if (!isMessageTemplate(data)) throw new TemplateMalformedError();
  return data;
}
