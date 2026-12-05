# Inbox: Students / Teachers tabs, Open by default

Status: approved 2026-12-05.

## Why

Two very different groups write in: teachers and school staff the team
already knows (they have metadata), and students who arrive from the book
site's support links, mostly about activation keys. Mixing them buries the
handful of teacher conversations (8 active in the last 30 days, against
171 student ones). Conversations are closed once handled and reopen when
the contact writes again, so "Open" is the working queue and should be the
default view instead of "All".

## Goals

- The inbox shows Students and Teachers in separate tabs; never mixed.
- A contact is a **teacher** when its `role` custom field has any
  non-blank value (teachers, coordinators, principals, deputies). Everyone
  else is a **student**.
- The status filter starts on **Open** every time the inbox loads.

## Non-goals

- No change to the dashboard, notifications, contacts page or broadcasts.
- No database column, migration or setting for the split.

## Approaches

1. **Embed custom values in the existing conversation query and split in
   the browser** (chosen). The inbox already loads every conversation with
   its contact and tags through one select (`CONVERSATION_SELECT`); adding
   `contact_custom_values` to it reaches every path that loads
   conversations (initial load, resync, single-row refetch after realtime).
   No migration, no API.
2. A stored `is_teacher` flag on contacts: needs a hand-applied production
   migration and has to be kept in sync when a role changes. Nothing to
   gain at ~700 contacts.
3. A configurable "split the inbox by field X" setting: generality nobody
   needs.

## Design

- `CONVERSATION_SELECT` embeds `contact_custom_values(value,
  custom_fields(field_name))`; `normalizeConversation` flattens it to
  `contact.custom_field_values: Record<field_name, value>`.
- `conversationAudience(conversation)` returns `"teachers"` when
  `custom_field_values.role` is non-blank after trimming, else
  `"students"`.
- Conversation list: a two-tab switch `Students | Teachers` above the
  search box. Each tab shows the number of its conversations with unread
  messages, independent of the other filters. All other filters (status,
  tags, company, search) apply within the selected tab.
- The status filter starts on `open` (was `all`) when the URL names no
  filter (`parseInboxFilter` fallback); dashboard links such as
  `/inbox?filter=waiting` still pick their own. Not remembered.
- The selected tab is remembered per browser in `localStorage`
  (`wacrm.inbox.audience`), defaulting to Students; reads/writes are
  wrapped so a blocked storage falls back to Students.
- When the active conversation changes (click, deep link from a
  notification or URL) and it belongs to the other tab, the list switches
  to that tab once; switching tabs by hand afterwards is not overridden.
- New labels added to every shipped locale (`en`, `es`, `ko`, `pt`).

## Left to the builder / my calls

- Search stays within the current tab.
- Filling in a contact's role while the inbox is open moves its
  conversation on the next reload or tab refocus (existing resync), not
  instantly.
