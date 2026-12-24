import {
  listContactsByIds,
  listTagsByIds,
  type ContactDto,
  type TagDto,
} from '@/lib/db/repositories/contact.repo';
import type { ConversationDto } from '@/lib/db/repositories/inbox.repo';

export type HydratedConversation = ConversationDto & {
  contact: (ContactDto & {
    tags: TagDto[];
    contact_tags: Array<{ tag_id: string; tags: TagDto }>;
  }) | null;
};

export async function hydrateConversationsWithContacts(
  accountId: string,
  conversations: ConversationDto[],
): Promise<HydratedConversation[]> {
  if (conversations.length === 0) return [];
  const contactIds = [...new Set(conversations.map((c) => c.contact_id).filter(Boolean))];
  const contacts = await listContactsByIds(accountId, contactIds);
  const allTagIds = [...new Set(contacts.flatMap((c) => c.tag_ids ?? []))];
  const tags = allTagIds.length > 0 ? await listTagsByIds(accountId, allTagIds) : [];
  const tagById = new Map(tags.map((t) => [t.id, t]));
  const contactById = new Map(contacts.map((c) => [c.id, c]));

  return conversations.map((conv) => {
    const contact = contactById.get(conv.contact_id);
    if (!contact) return { ...conv, contact: null };
    const resolvedTags = (contact.tag_ids ?? [])
      .map((id) => tagById.get(id))
      .filter((t): t is TagDto => Boolean(t));
    return {
      ...conv,
      contact: {
        ...contact,
        tags: resolvedTags,
        contact_tags: resolvedTags.map((t) => ({ tag_id: t.id, tags: t })),
      },
    };
  });
}
