import type { Conversation, Contact, Tag } from "@/types";

/**
 * Conversation select that embeds the contact plus its tags and custom
 * field values, so the Inbox can filter by tag and split students from
 * teachers without a second round-trip. {@link normalizeConversation}
 * flattens the join rows onto `contact.tags` and `contact.custom_field_values`.
 */
export const CONVERSATION_SELECT =
  "*, contact:contacts(*, contact_tags(tags(*)), contact_custom_values(value, custom_fields(field_name)))";

type RawCustomValue = {
  value: string | null;
  custom_fields: { field_name: string } | null;
};

/** Raw shape returned by {@link CONVERSATION_SELECT} before flattening. */
type RawContact = Contact & {
  contact_tags?: { tags: Tag | null }[];
  contact_custom_values?: RawCustomValue[];
};
type RawConversation = Omit<Conversation, "contact"> & {
  contact?: RawContact | null;
};

/**
 * Flatten the embedded `contact_tags(tags(*))` join into `contact.tags`.
 * Safe to call on rows fetched with {@link CONVERSATION_SELECT}; a row with
 * no contact (e.g. a freshly-inserted conversation) passes through untouched.
 */
export function normalizeConversation(raw: RawConversation): Conversation {
  const rawContact = raw.contact;
  if (!rawContact) return raw as Conversation;

  const { contact_tags, contact_custom_values, ...contact } = rawContact;
  const normalizedContact: Contact = {
    ...contact,
    tags: (contact_tags ?? [])
      .map((ct) => ct.tags)
      .filter((t): t is Tag => t != null),
  };
  if (contact_custom_values) {
    const values: Record<string, string> = {};
    for (const row of contact_custom_values) {
      const name = row.custom_fields?.field_name;
      if (name && row.value != null) values[name] = row.value;
    }
    normalizedContact.custom_field_values = values;
  }
  return { ...raw, contact: normalizedContact };
}

export function normalizeConversations(
  rows: RawConversation[],
): Conversation[] {
  return rows.map(normalizeConversation);
}

export interface ContactFilters {
  /** Tag ids; a conversation matches if its contact has ANY of them (OR). */
  tagIds: string[];
  /** Exact company match, or null for no company filter. */
  company: string | null;
}

/**
 * Whether a conversation passes the contact-based Inbox filters (issue #272).
 * Empty `tagIds` and null `company` are no-ops, so the default (no filters)
 * always matches. Tags use OR logic, consistent with Broadcast audiences.
 */
export function matchesContactFilters(
  conversation: Conversation,
  { tagIds, company }: ContactFilters,
): boolean {
  if (tagIds.length > 0) {
    const contactTagIds = conversation.contact?.tags ?? [];
    if (!contactTagIds.some((t) => tagIds.includes(t.id))) return false;
  }

  if (company !== null && conversation.contact?.company?.trim() !== company) {
    return false;
  }

  return true;
}

/** Which Inbox tab a conversation belongs to. */
export type InboxAudience = "students" | "teachers";

/** Tab order in the Inbox; the first is the default. */
export const INBOX_AUDIENCES: readonly InboxAudience[] = ["students", "teachers"];

/**
 * Custom field that marks a contact as school staff. Teachers, coordinators,
 * principals and deputies all carry one; students who arrive from the book
 * site's support links never do.
 */
export const TEACHER_ROLE_FIELD = "role";

/**
 * A conversation is a teacher's when its contact has a non-blank `role`
 * custom value; everything else, including a contact whose custom values
 * weren't loaded, is a student's.
 */
export function conversationAudience(
  conversation: Conversation,
): InboxAudience {
  const role = conversation.contact?.custom_field_values?.[TEACHER_ROLE_FIELD];
  return role?.trim() ? "teachers" : "students";
}

/**
 * Conversations with unread messages in each tab. Ignores the status, tag
 * and search filters so a tab's badge never hides a waiting message.
 */
export function countUnreadByAudience(
  conversations: Conversation[],
): Record<InboxAudience, number> {
  const counts: Record<InboxAudience, number> = { students: 0, teachers: 0 };
  for (const c of conversations) {
    if (c.unread_count > 0) counts[conversationAudience(c)] += 1;
  }
  return counts;
}

/** The tab remembered in browser storage, or Students for anything else. */
export function parseStoredAudience(value: string | null): InboxAudience {
  return value === "teachers" ? "teachers" : "students";
}
