# Inbox Students / Teachers Tabs Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Split the inbox conversation list into Students and Teachers tabs and open it on the "Open" status filter.

**Architecture:** The shared conversation select embeds each contact's custom values; normalization flattens them to a field-name map; a pure helper classifies a conversation's audience; the list component renders the tabs and filters by audience before the existing filters.

**Tech Stack:** Next.js 16 / React 19, Supabase JS (PostgREST embeds), next-intl, Vitest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-05-inbox-audience-tabs-design.md`

## Global Constraints

- Teacher = `role` custom field non-blank after trim; everyone else = student.
- Status filter starts on `open` when the URL names no filter (`parseInboxFilter` fallback in `src/lib/inbox/inbox-filters.ts`); not persisted.
- Tab persisted in `localStorage` key `wacrm.inbox.audience`, default `students`, every access in try/catch.
- Labels in every `messages/*.json` (`en`, `es`, `ko`, `pt`).
- No migration, no API change.

## Review Focus

- A contact with `role` = `"  "` (whitespace) → student.
- A conversation with no contact, or a contact without embedded custom values (e.g. realtime-inserted row before refetch) → student, no crash.
- Deep link to a teacher conversation while on Students → switches to Teachers once; switching back by hand stays put.
- `localStorage` holding a junk value or throwing → Students.
- Unread badge counts ignore the status/tag/search filters.

---

### Task 1: Embed and classify custom values

**Files:**
- Modify: `src/lib/inbox/conversations.ts`, `src/types/index.ts` (Contact)
- Test: `src/lib/inbox/conversations.test.ts`

**Interfaces:**
- Produces: `Contact.custom_field_values?: Record<string, string>`;
  `type InboxAudience = "students" | "teachers"`;
  `conversationAudience(c: Conversation): InboxAudience`;
  `CONVERSATION_SELECT = "*, contact:contacts(*, contact_tags(tags(*)), contact_custom_values(value, custom_fields(field_name)))"`.

- [ ] Tests: `normalizeConversation` flattens `contact_custom_values` to `{ role: "מנהל", town: "x" }` and drops rows with a null field or null value; `conversationAudience` returns `teachers` for role `"מורה מקצועי"`, `students` for role `"  "`, no role, no `custom_field_values`, no contact.
- [ ] Run `npx vitest run src/lib/inbox/conversations.test.ts` → FAIL.
- [ ] Implement; run again → PASS.
- [ ] Commit.

### Task 2: Tabs and Open default in the conversation list

**Files:**
- Modify: `src/components/inbox/conversation-list.tsx`, `messages/en.json`, `messages/ko.json`
- Test: `src/components/inbox/conversation-list.test.tsx` (new)

**Interfaces:**
- Consumes: `conversationAudience`, `InboxAudience` from Task 1.
- Produces: message keys `Inbox.conversationList.audienceStudents` / `audienceTeachers`.

- [ ] Tests (render with a mocked Supabase client returning no rows, conversations passed as props):
  only student conversations shown by default; clicking Teachers shows only teachers;
  a closed conversation is hidden by default (Open filter); unread badge counts per tab;
  `activeConversationId` of a teacher conversation switches to Teachers; stored `teachers` restores the tab; junk stored value → Students.
- [ ] Run → FAIL. Implement. Run → PASS.
- [ ] `npm run typecheck`, `npm run lint`, `npm test` all clean.
- [ ] Commit.
