import type { Contact } from '@/types';

export type NewConversationContact = Pick<
  Contact,
  'id' | 'name' | 'phone' | 'wa_username' | 'wa_user_id' | 'avatar_url'
>;
